// From a report to what the shared components draw. The same rules decide what blocks here and in
// the task: this only groups and names it.
import { fixKey, gateCells, planFixes, type Fix, type PlanFinding } from '@shiftguard/core/fixes';
import type { Filters, FindingView, FixGroup, Lane } from '@shiftguard/design';
import { applyFilter, findingStatus, sortFindings, type StatusFilter } from './filters.js';
import type { PipelineSummary, Scope, Threshold } from './hub.js';
import type { Report, ReportFinding } from './report.js';

export interface Policy {
  threshold: Threshold;
  scope: Scope;
}
export const policyOf = (report: Report): Policy => ({
  threshold: report.gate.threshold,
  scope: report.gate.scope ?? 'all',
});

type Planned = PlanFinding & { finding: ReportFinding };

const planned = (f: ReportFinding): Planned => ({
  fingerprint: f.fingerprint,
  tool: f.tool,
  ruleId: f.ruleId,
  title: f.title,
  severity: f.severity,
  file: f.file,
  packageName: f.package?.name,
  installedVersion: f.package?.installedVersion,
  fixedVersion: f.package?.fixedVersion,
  finding: f,
});

const isBlocking =
  (policy: Policy) =>
  (f: Planned): boolean =>
    findingStatus(f.finding, policy.threshold, policy.scope) === 'blocking';

const active = (report: Report) =>
  report.findings.filter((f) => f.suppression === undefined).map(planned);

export const scannerFailed = (report: Report): boolean =>
  report.tools.some((t) => t.status === 'failed');

function laneOf(
  id: string,
  sub: string | undefined,
  findings: readonly Planned[],
  policy: Policy,
  fixes: readonly Fix[],
): Lane {
  const blocks = isBlocking(policy);
  return {
    id,
    label: id,
    sub,
    ...gateCells(findings, blocks, fixes),
    blocking: findings.filter(blocks).length,
    total: findings.length,
  };
}

/** One lane per file, the ones that stop the build first. */
export function buildLanes(
  report: Report,
  countRules: (rules: number) => string,
): { lanes: Lane[]; fixes: Fix[] } {
  const policy = policyOf(report);
  const findings = active(report);
  const fixes = planFixes(findings, isBlocking(policy));
  const byFile = new Map<string, Planned[]>();
  for (const f of findings) {
    // Findings of a whole image or repository have no file: the scanner names the lane.
    const place = f.file ?? f.tool;
    byFile.set(place, [...(byFile.get(place) ?? []), f]);
  }
  const lanes = [...byFile].map(([file, list]) =>
    laneOf(file, countRules(new Set(list.map((f) => f.ruleId)).size), list, policy, fixes),
  );
  lanes.sort(
    (a, b) => b.blocking - a.blocking || b.total - a.total || a.label.localeCompare(b.label),
  );
  return { lanes, fixes };
}

/** One lane per pipeline of the project, under the policy that is being tried. */
export function simulatedLanes(
  pipelines: readonly PipelineSummary[],
  policy: Policy | undefined,
): Lane[] {
  return pipelines.map((p) => {
    const { report } = p.latest;
    return {
      ...laneOf(String(p.definitionId), undefined, active(report), policy ?? policyOf(report), []),
      label: p.definitionName,
      scannerFailed: scannerFailed(report),
    };
  });
}

export function toView(f: ReportFinding, policy: Policy): FindingView {
  return {
    id: f.fingerprint,
    severity: f.severity,
    status: f.suppression === undefined ? 'active' : 'suppressed',
    blocks: findingStatus(f, policy.threshold, policy.scope) === 'blocking',
    tool: f.tool,
    ruleId: f.ruleId,
    title: f.title,
    file: f.file,
    startLine: f.startLine,
    cve: f.cve,
    packageName: f.package?.name,
    installedVersion: f.package?.installedVersion,
    fixedVersion: f.package?.fixedVersion,
    exceptionUntil: f.suppression?.expires,
    introduced: f.introduced,
  };
}

const STATUSES: Record<Filters['status'], StatusFilter[]> = {
  active: ['blocking', 'active'],
  suppressed: ['suppressed'],
  new: ['new'],
  // A report only has what the scan found: nothing fixed is in it.
  fixed: [],
  all: [],
};

export function filterFindings(report: Report, filters: Filters): ReportFinding[] {
  const { threshold, scope } = policyOf(report);
  return sortFindings(
    applyFilter(
      report.findings,
      {
        keyword: filters.q,
        severities: filters.severity,
        tools: filters.tool === '' ? [] : [filters.tool],
        files: [],
        statuses: STATUSES[filters.status],
      },
      threshold,
      scope,
    ),
  );
}

/** Groups by the change that closes them. The advice counts every active finding, filtered or not. */
export function groupFindings(report: Report, findings: readonly ReportFinding[]): FixGroup[] {
  const policy = policyOf(report);
  const blocks = isBlocking(policy);
  const advice = new Map(planFixes(active(report), blocks).map((fix) => [fix.key, fix]));
  const list = findings.map(planned);
  const members = new Map<string, Planned[]>();
  for (const f of list) {
    const key = fixKey(f);
    members.set(key, [...(members.get(key) ?? []), f]);
  }
  return planFixes(list, blocks).map((group) => {
    const items = members.get(group.key) ?? [];
    return {
      fix: advice.get(group.key) ?? group,
      total: items.length,
      blocking: items.filter(blocks).length,
      bySeverity: group.bySeverity,
      items: items.map((f) => toView(f.finding, policy)),
    };
  });
}

/** Azure DevOps sends its theme as CSS colors: dark when its background is closer to black. */
export function isDarkColor(color: string): boolean {
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color.trim());
  const parts =
    hex === null
      ? (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
      : hex.slice(1).map((v) => Number.parseInt(v, 16));
  const [r, g, b] = parts;
  if (r === undefined || g === undefined || b === undefined) return false;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
}
