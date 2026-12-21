import { SEVERITIES, type ReportFinding, type Severity } from './report.js';

export type FindingStatus = 'blocking' | 'active' | 'suppressed';
/** Status filter values: a status, or "new" for findings this pull request introduced. */
export type StatusFilter = FindingStatus | 'new';

export interface FindingFilter {
  keyword: string;
  tools: string[];
  severities: Severity[];
  files: string[];
  statuses: StatusFilter[];
}

export const EMPTY_FILTER: FindingFilter = {
  keyword: '',
  tools: [],
  severities: [],
  files: [],
  statuses: [],
};

const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const THRESHOLD_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, none: -1 };

/** With scope "new", only findings the pull request introduced can block. */
export function findingStatus(
  finding: ReportFinding,
  threshold: string,
  scope = 'all',
): FindingStatus {
  if (finding.suppression !== undefined) return 'suppressed';
  const limit = THRESHOLD_RANK[threshold] ?? -1;
  const counts = scope !== 'new' || finding.introduced !== false;
  return counts && RANK[finding.severity] <= limit ? 'blocking' : 'active';
}

export function applyFilter(
  findings: readonly ReportFinding[],
  filter: FindingFilter,
  threshold: string,
  scope = 'all',
): ReportFinding[] {
  const keyword = filter.keyword.trim().toLowerCase();
  const onlyNew = filter.statuses.includes('new');
  const statuses = filter.statuses.filter((s) => s !== 'new');
  return findings.filter((f) => {
    if (filter.tools.length > 0 && !filter.tools.includes(f.tool)) return false;
    if (filter.severities.length > 0 && !filter.severities.includes(f.severity)) return false;
    if (filter.files.length > 0 && !filter.files.includes(f.file ?? '')) return false;
    if (onlyNew && f.introduced !== true) return false;
    if (statuses.length > 0 && !statuses.includes(findingStatus(f, threshold, scope))) return false;
    if (keyword !== '') {
      const haystack = [
        f.ruleId,
        f.title,
        f.file,
        f.package?.name,
        f.cve,
        f.suppression?.exceptionId,
      ]
        .filter((v): v is string => v !== undefined)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(keyword)) return false;
    }
    return true;
  });
}

/** Active first, then by severity, file and line, so the list reads as a work queue. */
export function sortFindings(findings: readonly ReportFinding[]): ReportFinding[] {
  return [...findings].sort(
    (a, b) =>
      Number(a.suppression !== undefined) - Number(b.suppression !== undefined) ||
      RANK[a.severity] - RANK[b.severity] ||
      (a.file ?? '').localeCompare(b.file ?? '') ||
      (a.startLine ?? 0) - (b.startLine ?? 0) ||
      a.ruleId.localeCompare(b.ruleId),
  );
}

export function distinct(
  findings: readonly ReportFinding[],
  pick: (f: ReportFinding) => string | undefined,
): string[] {
  return [
    ...new Set(findings.map(pick).filter((v): v is string => v !== undefined && v !== '')),
  ].sort();
}

export function countBySeverity(findings: readonly ReportFinding[]): Record<Severity, number> {
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
  for (const f of findings) {
    if (f.suppression === undefined) counts[f.severity] += 1;
  }
  return counts;
}

/**
 * The shiftguard.yml entry a developer pastes to request an exception for one finding.
 * Scoped to the fingerprint (the narrowest scope); reason, approvers and expiry are left
 * for the requester and approver to fill in: nothing is pre-approved.
 */
export function exceptionSnippet(finding: ReportFinding, today: Date): string {
  const expires = new Date(today.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
  const location =
    finding.file === undefined
      ? ''
      : ` in ${finding.file}${finding.startLine === undefined ? '' : `:${String(finding.startLine)}`}`;
  return [
    `  # ${finding.ruleId}${location}`.replace(/[\r\n]+/g, ' '),
    '  - type: false-positive # or remediation-pending / risk-acceptance',
    '    scope:',
    `      fingerprint: ${finding.fingerprint}`,
    "    reason: 'Explain why this finding is safe or how it will be fixed'",
    '    approvedBy: [security.approver]',
    '    ticket: https://dev.azure.com/<org>/<project>/_workitems/edit/<id>',
    `    expires: ${expires}`,
  ].join('\n');
}
