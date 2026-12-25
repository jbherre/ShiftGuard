import { z } from 'zod';
import { fixKey, gateCells, planFixes, type Fix } from '@shiftguard/core/fixes';
import {
  bySeverity,
  countActive,
  dailyTrend,
  dueAt,
  timeToFix,
  topRules,
  type MetricFinding,
  type MetricScan,
} from '@shiftguard/core/metrics';
import { SEVERITIES, type Severity } from '@shiftguard/core/report-schema';
import { isFailThreshold, meetsThreshold } from '@shiftguard/core/severity';
import {
  codeUrl,
  groupByRepository,
  repositoryOf,
  type RepositoryGroup,
  type RepositoryInfo,
} from './repositories.js';

/** Rows as the ingest Lambda writes them; only the fields the portal shows. */
export interface FindingRow extends MetricFinding {
  pipeline: string;
  fingerprint: string;
  file?: string;
  startLine?: number;
  cve?: string;
  packageName?: string;
  installedVersion?: string;
  fixedVersion?: string;
  lastSeen: string;
  reopenedAt?: string;
  description?: string;
  helpUri?: string;
  cwe?: string[];
  score?: number;
  suppressionNote?: string;
  /** Missing in what was stored before it was recorded. */
  exceptionId?: string;
  severitySource?: string;
  /** Only sample data carries it; for real findings it comes from their repository. */
  codeUrl?: string;
  [detail: string]: unknown;
}

export interface ScanRow extends MetricScan {
  gate: string;
  threshold: string;
  blocking: number;
  tools: string[];
  source?: {
    repository?: string;
    provider?: 'azure-repos' | 'github';
    branch?: string;
    commit?: string;
    pipeline?: string;
  };
}

export interface PipelineRow extends ScanRow {
  active: number;
  suppressed: number;
  updatedAt: string;
}

const listOf = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .max(200)
    .transform((v) => v.split(','))
    .pipe(z.array(z.enum(values)).max(values.length));

export const findingsQuery = z.object({
  pipeline: z.string().min(1).max(300).optional(),
  repository: z.string().min(1).max(600).optional(),
  severity: listOf(SEVERITIES).optional(),
  status: listOf(['active', 'suppressed', 'fixed']).default(['active']),
  tool: z.string().max(50).optional(),
  q: z.string().max(200).optional(),
  /** fix: pages of corrections with their findings. none: pages of findings. */
  group: z.enum(['none', 'fix']).default('none'),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type FindingsQuery = z.infer<typeof findingsQuery>;

type Blocks = (f: FindingRow) => boolean;

/** Whether a finding stops the build of its pipeline, by the policy of its latest scan. */
export function blocker(pipelines: readonly PipelineRow[]): Blocks {
  const thresholds = new Map(pipelines.map((p) => [p.pipeline, p.threshold]));
  return (f) => {
    const threshold = thresholds.get(f.pipeline);
    return (
      f.status === 'active' && isFailThreshold(threshold) && meetsThreshold(f.severity, threshold)
    );
  };
}

const byImportance = (a: FindingRow, b: FindingRow) =>
  bySeverity(a.severity, b.severity) ||
  a.ruleId.localeCompare(b.ruleId) ||
  a.fingerprint.localeCompare(b.fingerprint);

/** A group shows at most this many findings; the rest are counted. */
const PER_GROUP = 100;

export function selectFindings(
  rows: readonly FindingRow[],
  query: FindingsQuery,
  pipelines: readonly PipelineRow[],
  blocks: Blocks = blocker(pipelines),
) {
  const show = summarizer(pipelines, blocks);
  const needle = query.q?.trim().toLowerCase() ?? '';
  const matches = rows
    .filter(
      (f) =>
        query.status.includes(f.status) &&
        (query.severity?.includes(f.severity) ?? true) &&
        (query.tool === undefined || f.tool === query.tool) &&
        (needle === '' ||
          [f.title, f.ruleId, f.file, f.cve, f.packageName].some(
            (v) => v?.toLowerCase().includes(needle) ?? false,
          )),
    )
    .sort(byImportance);
  const page = <T>(list: readonly T[]) => list.slice(query.offset, query.offset + query.limit);
  const head = {
    total: matches.length,
    blocking: matches.filter(blocks).length,
    // What the filters can choose from, whatever is filtered now.
    tools: [...new Set(rows.map((f) => f.tool))].sort(),
  };
  if (query.group === 'none') {
    return { ...head, items: page(matches).map(show) };
  }

  // The advice looks at every active finding of the group, so a filter does not change it.
  const advice = new Map(planFixes(rows.filter(isActive), blocks).map((fix) => [fix.key, fix]));
  const members = new Map<string, FindingRow[]>();
  for (const f of matches) {
    const key = fixKey(f);
    const list = members.get(key);
    if (list === undefined) members.set(key, [f]);
    else list.push(f);
  }
  const groups = planFixes(matches, blocks).map((group) => ({
    // Only suppressed or fixed findings: nothing active to advise on, the group speaks for itself.
    fix: advice.get(group.key) ?? group,
    total: group.total,
    blocking: (members.get(group.key) ?? []).filter(blocks).length,
    bySeverity: group.bySeverity,
    findings: members.get(group.key) ?? [],
  }));
  groups.sort((a, b) => b.blocking - a.blocking || b.total - a.total);
  return {
    ...head,
    totalGroups: groups.length,
    groups: page(groups).map(({ findings, ...group }) => ({
      ...group,
      items: findings.slice(0, PER_GROUP).map(show),
    })),
  };
}

const isActive = (f: FindingRow) => f.status === 'active';

/** What a list says of each finding, with the link to its line in the scanned commit. */
function summarizer(pipelines: readonly PipelineRow[], blocks: Blocks) {
  const byId = new Map(pipelines.map((p) => [p.pipeline, p]));
  return (f: FindingRow) => {
    const { pipeline, fingerprint, status, severity, tool, ruleId, title } = f;
    const { file, startLine, cve, packageName, installedVersion, fixedVersion } = f;
    const { firstSeen, lastSeen, fixedAt } = f;
    const from = byId.get(pipeline);
    return {
      ...{ pipeline, fingerprint, status, severity, tool, ruleId, title },
      ...{ file, startLine, cve, packageName, installedVersion, fixedVersion },
      ...{ firstSeen, lastSeen, fixedAt, dueAt: dueAt(f), blocks: blocks(f) },
      repository: from === undefined ? undefined : repositoryOf(from).id,
      codeUrl: from === undefined ? undefined : codeUrl(from, f),
    };
  };
}
export type FindingSummary = ReturnType<ReturnType<typeof summarizer>>;

/** `group`: its repository, to know who else has it and what one change closes. */
export function findingDetail(finding: FindingRow, group: RepositoryGroup, from: PipelineRow) {
  const merged = group.findings.find((f) => f.fingerprint === finding.fingerprint);
  const own = { ...finding, repository: group.info.id };
  const key = fixKey(own);
  const fix = planFixes(
    group.findings.filter((f) => isActive(f) && fixKey(f) === key),
    group.blocks,
  )[0];
  return {
    ...own,
    blocks: merged !== undefined && group.blocks(merged),
    dueAt: dueAt(finding),
    fix,
    codeUrl: codeUrl(from, finding),
    pipelines: merged?.pipelines ?? [finding.pipeline],
  };
}

const PERIOD_DAYS = 30;
const DUE_LIMIT = 6;
/** Fixes that do not close anything (no version published yet) cannot be planned. */
const plannable = (fixes: readonly Fix[]) => fixes.filter((f) => f.closes > 0).slice(0, 200);

/** One cell per active finding. The id of a cell is <pipeline>~<fingerprint>, as in addresses. */
function draw(findings: readonly FindingRow[], blocks: Blocks, fixes: readonly Fix[]) {
  const own = findings.filter(isActive);
  const pipelineOf = new Map(own.map((f) => [f.fingerprint, f.pipeline]));
  const { cells, ...rest } = gateCells(own, blocks, fixes);
  return {
    active: own.length,
    blocking: own.filter(blocks).length,
    cells: cells.map((c) => ({ ...c, id: `${pipelineOf.get(c.id) ?? ''}~${c.id}` })),
    ...rest,
  };
}

/** The lane of one pipeline: its latest result and one cell per active finding. */
function lane(
  p: PipelineRow,
  findings: readonly FindingRow[],
  blocks: Blocks,
  fixes: readonly Fix[],
) {
  const { pipeline, buildId, generatedAt, gate, threshold, source, bySeverity: counts, tools } = p;
  const own = findings.filter((f) => f.pipeline === pipeline);
  return {
    ...{ pipeline, buildId, generatedAt, gate, threshold, source, tools, bySeverity: counts },
    suppressed: p.suppressed,
    ...draw(own, blocks, fixes),
  };
}

/** What a list says of a repository. */
function repositorySummary({ info, pipelines, findings, blocks }: RepositoryGroup) {
  const active = findings.filter(isActive);
  const thresholds = pipelines.map((p) => p.threshold).filter(isFailThreshold);
  return {
    ...info,
    pipelines: pipelines.map(({ pipeline, gate, source }) => ({ pipeline, gate, source })),
    generatedAt: pipelines.map((p) => p.generatedAt).reduce((a, b) => (a > b ? a : b)),
    bySeverity: countActive(findings) as Record<Severity, number>,
    active: active.length,
    blocking: active.filter(blocks).length,
    suppressed: findings.filter((f) => f.status === 'suppressed').length,
    files: new Set(active.flatMap((f) => (f.file === undefined ? [] : [f.file]))).size,
    /** The strictest of its pipelines: the one that stops the most. */
    threshold: [...SEVERITIES].reverse().find((s) => thresholds.some((t) => t === s)) ?? 'none',
    /** A gate can be closed without findings, when a scanner did not finish. */
    scannerFailed: pipelines.some((p) => p.gate === 'failed' && p.blocking === 0),
  };
}

const byTrouble = (
  a: { blocking: number; active: number; id: string },
  b: { blocking: number; active: number; id: string },
) => b.blocking - a.blocking || b.active - a.active || a.id.localeCompare(b.id);

export function repositoryList(pipelines: readonly PipelineRow[], findings: readonly FindingRow[]) {
  return groupByRepository(pipelines, findings).map(repositorySummary).sort(byTrouble);
}
export type RepositorySummary = ReturnType<typeof repositoryList>[number];

const FILES = 200;

export function repositoryDetail(group: RepositoryGroup) {
  const { findings, blocks, pipelines } = group;
  const active = findings.filter(isActive);
  const fixes = planFixes(active, blocks);
  const show = summarizer(pipelines, blocks);
  const files = new Map<string, FindingRow[]>();
  for (const f of [...active].sort(byImportance)) {
    if (f.file === undefined) continue;
    const list = files.get(f.file);
    if (list === undefined) files.set(f.file, [f]);
    else list.push(f);
  }
  return {
    lane: { ...repositorySummary(group), ...draw(findings, blocks, fixes) },
    fixes: fixes.slice(0, 200),
    pipelines,
    totalFiles: files.size,
    files: [...files]
      .map(([file, own]) => ({
        id: file,
        file,
        active: own.length,
        blocking: own.filter(blocks).length,
        bySeverity: countActive(own),
        // The line of its worst finding: where to start reading.
        codeUrl: own.map((f) => show(f).codeUrl).find((url) => url !== undefined),
      }))
      .sort(byTrouble)
      .slice(0, FILES),
  };
}
export type RepositoryDetail = ReturnType<typeof repositoryDetail>;

export function overview(
  pipelines: readonly PipelineRow[],
  rows: readonly FindingRow[],
  scans: readonly ScanRow[],
  now: Date,
) {
  const since = new Date(now.getTime() - PERIOD_DAYS * 86_400_000);
  const groups = groupByRepository(pipelines, rows);
  // One problem found by two pipelines of a repository is one problem.
  const findings = groups.flatMap((g) => g.findings);
  const blocks: Blocks = (f) => f['stops'] === true;
  const fixes = planFixes(findings.filter(isActive), blocks);
  const show = summarizer(pipelines, blocks);
  return {
    periodDays: PERIOD_DAYS,
    pipelines: pipelines.length,
    failing: pipelines.filter((p) => p.gate === 'failed').length,
    active: countActive(findings) as Record<Severity, number>,
    suppressed: findings.filter((f) => f.status === 'suppressed').length,
    timeToFix: timeToFix(findings, since),
    topRules: topRules(findings, 10),
    trend: dailyTrend(scans, now, PERIOD_DAYS),
    lanes: groups
      .map((g) => ({ ...repositorySummary(g), ...draw(g.findings, g.blocks, fixes) }))
      .sort(byTrouble),
    fixes: plannable(fixes),
    due: findings
      .filter((f) => dueAt(f) !== undefined)
      .sort((a, b) => (dueAt(a) ?? '').localeCompare(dueAt(b) ?? '') || byImportance(a, b))
      .slice(0, DUE_LIMIT)
      .map(show),
  };
}
export type Overview = ReturnType<typeof overview>;
export type FindingsPage = ReturnType<typeof selectFindings>;
export type FindingDetail = ReturnType<typeof findingDetail>;

const HISTORY = 12;

export function pipelineDetail(
  pipeline: PipelineRow,
  findings: readonly FindingRow[],
  scans: readonly ScanRow[],
) {
  const blocks = blocker([pipeline]);
  const fixes = planFixes(findings.filter(isActive), blocks);
  return {
    lane: lane(pipeline, findings, blocks, fixes),
    // All of them, also those without a published fix: the page shows one lane per correction.
    fixes: fixes.slice(0, 200),
    history: scans
      .slice(0, HISTORY)
      .reverse()
      .map(({ buildId, generatedAt, gate, blocking }) => ({
        ...{ buildId, generatedAt, gate, blocking },
      })),
  };
}
export type PipelineDetail = ReturnType<typeof pipelineDetail>;

/** Administration: which pipelines report, and when they last did. Always the real ones. */
export const connectedPipelines = (pipelines: readonly PipelineRow[]) =>
  pipelines
    .map((p) => {
      const { pipeline, source, buildId, generatedAt, active } = p;
      return { pipeline, source, buildId, generatedAt, active, repository: repositoryOf(p) };
    })
    .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
export type ConnectedPipeline = ReturnType<typeof connectedPipelines>[number];
export type { RepositoryInfo };
export type {
  AuditList,
  RequestDetail,
  RequestEventView,
  RequestList,
  RequestOptions,
  RequestSummary,
} from './requests.js';
