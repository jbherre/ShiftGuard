import { z } from 'zod';
import {
  bySeverity,
  countActive,
  dailyTrend,
  timeToFix,
  topRules,
  type MetricFinding,
  type MetricScan,
} from '@shiftguard/core/metrics';
import { SEVERITIES, type Severity } from '@shiftguard/core/report-schema';

/** Rows as the ingest Lambda writes them; only the fields the portal shows. */
export interface FindingRow extends MetricFinding {
  pipeline: string;
  fingerprint: string;
  file?: string;
  startLine?: number;
  cve?: string;
  packageName?: string;
  fixedVersion?: string;
  lastSeen: string;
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
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type FindingsQuery = z.infer<typeof findingsQuery>;

export function selectFindings(rows: readonly FindingRow[], query: FindingsQuery) {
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
    .sort(
      (a, b) =>
        bySeverity(a.severity, b.severity) ||
        a.ruleId.localeCompare(b.ruleId) ||
        a.fingerprint.localeCompare(b.fingerprint),
    );
  return {
    total: matches.length,
    items: matches.slice(query.offset, query.offset + query.limit).map(summary),
  };
}

function summary(f: FindingRow) {
  const { pipeline, fingerprint, status, severity, tool, ruleId, title } = f;
  const { file, startLine, cve, packageName, fixedVersion, firstSeen, lastSeen, fixedAt } = f;
  return {
    ...{ pipeline, fingerprint, status, severity, tool, ruleId, title },
    ...{ file, startLine, cve, packageName, fixedVersion, firstSeen, lastSeen, fixedAt },
  };
}

const PERIOD_DAYS = 30;

export function overview(
  pipelines: readonly PipelineRow[],
  findings: readonly FindingRow[],
  scans: readonly ScanRow[],
  now: Date,
) {
  const since = new Date(now.getTime() - PERIOD_DAYS * 86_400_000);
  const active: Record<Severity, number> = countActive(findings);
  return {
    periodDays: PERIOD_DAYS,
    pipelines: pipelines.length,
    failing: pipelines.filter((p) => p.gate === 'failed').length,
    active,
    suppressed: findings.filter((f) => f.status === 'suppressed').length,
    timeToFix: timeToFix(findings, since),
    topRules: topRules(findings, 10),
    trend: dailyTrend(scans, now, PERIOD_DAYS),
  };
}
