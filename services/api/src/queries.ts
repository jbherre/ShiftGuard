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
  [detail: string]: unknown;
}

export interface ScanRow extends MetricScan {
  gate: string;
  threshold: string;
  blocking: number;
  tools: string[];
  source?: { repository?: string; branch?: string; commit?: string; pipeline?: string };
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
) {
  const blocks = blocker(pipelines);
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
    return { ...head, items: page(matches).map((f) => summary(f, blocks)) };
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
      items: findings.slice(0, PER_GROUP).map((f) => summary(f, blocks)),
    })),
  };
}

const isActive = (f: FindingRow) => f.status === 'active';

function summary(f: FindingRow, blocks: Blocks) {
  const { pipeline, fingerprint, status, severity, tool, ruleId, title } = f;
  const { file, startLine, cve, packageName, installedVersion, fixedVersion } = f;
  const { firstSeen, lastSeen, fixedAt } = f;
  return {
    ...{ pipeline, fingerprint, status, severity, tool, ruleId, title },
    ...{ file, startLine, cve, packageName, installedVersion, fixedVersion },
    ...{ firstSeen, lastSeen, fixedAt, dueAt: dueAt(f), blocks: blocks(f) },
  };
}
export type FindingSummary = ReturnType<typeof summary>;

export function findingDetail(
  finding: FindingRow,
  siblings: readonly FindingRow[],
  pipelines: readonly PipelineRow[],
) {
  const blocks = blocker(pipelines);
  const key = fixKey(finding);
  const fix = planFixes(
    siblings.filter((f) => isActive(f) && fixKey(f) === key),
    blocks,
  )[0];
  return { ...finding, blocks: blocks(finding), dueAt: dueAt(finding), fix };
}

const PERIOD_DAYS = 30;
const DUE_LIMIT = 6;
/** Fixes that do not close anything (no version published yet) cannot be planned. */
const plannable = (fixes: readonly Fix[]) => fixes.filter((f) => f.closes > 0).slice(0, 200);

/** The lane of one pipeline: its latest result and one cell per active finding. */
function lane(
  p: PipelineRow,
  findings: readonly FindingRow[],
  blocks: Blocks,
  fixes: readonly Fix[],
) {
  const { pipeline, buildId, generatedAt, gate, threshold, source, bySeverity: counts, tools } = p;
  const own = findings.filter((f) => f.pipeline === pipeline && isActive(f));
  return {
    ...{ pipeline, buildId, generatedAt, gate, threshold, source, tools, bySeverity: counts },
    active: own.length,
    suppressed: p.suppressed,
    blocking: own.filter(blocks).length,
    ...gateCells(own, blocks, fixes),
  };
}

export function overview(
  pipelines: readonly PipelineRow[],
  findings: readonly FindingRow[],
  scans: readonly ScanRow[],
  now: Date,
) {
  const since = new Date(now.getTime() - PERIOD_DAYS * 86_400_000);
  const active: Record<Severity, number> = countActive(findings);
  const blocks = blocker(pipelines);
  const fixes = planFixes(findings.filter(isActive), blocks);
  return {
    periodDays: PERIOD_DAYS,
    pipelines: pipelines.length,
    failing: pipelines.filter((p) => p.gate === 'failed').length,
    active,
    suppressed: findings.filter((f) => f.status === 'suppressed').length,
    timeToFix: timeToFix(findings, since),
    topRules: topRules(findings, 10),
    trend: dailyTrend(scans, now, PERIOD_DAYS),
    lanes: pipelines
      .map((p) => lane(p, findings, blocks, fixes))
      .sort((a, b) => b.blocking - a.blocking || a.pipeline.localeCompare(b.pipeline)),
    fixes: plannable(fixes),
    due: findings
      .filter((f) => dueAt(f) !== undefined)
      .sort((a, b) => (dueAt(a) ?? '').localeCompare(dueAt(b) ?? '') || byImportance(a, b))
      .slice(0, DUE_LIMIT)
      .map((f) => summary(f, blocks)),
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
