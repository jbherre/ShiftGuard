import type { Finding } from '../model/finding.js';
import {
  SEVERITIES,
  meetsThreshold,
  type FailThreshold,
  type Severity,
} from '../severity/severity.js';

export type GateStatus = 'passed' | 'passed-with-issues' | 'failed';

/**
 * all: every active finding at or above the threshold blocks.
 * new: only findings this pull request introduces block ("clean as you code"); findings with
 * no baseline comparison (introduced undefined) still block, so a missing baseline fails safe.
 */
export const GATE_SCOPES = ['all', 'new'] as const;
export type GateScope = (typeof GATE_SCOPES)[number];

export interface Summary {
  total: number;
  active: number;
  suppressed: number;
  blocking: number;
  bySeverity: Record<Severity, number>;
  byTool: Record<string, number>;
}

export interface GateResult {
  status: GateStatus;
  threshold: FailThreshold;
  blocking: Finding[];
  summary: Summary;
}

/**
 * The gate fails when at least one *non-suppressed* finding is at or above the threshold.
 * `none` never fails (report-only); any active finding then yields `passed-with-issues`.
 */
export function evaluateGate(
  findings: readonly Finding[],
  threshold: FailThreshold,
  scope: GateScope = 'all',
): GateResult {
  const active = findings.filter((f) => f.suppression === undefined);
  const blocking = active.filter(
    (f) => meetsThreshold(f.severity, threshold) && (scope === 'all' || f.introduced !== false),
  );

  const bySeverity = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
  const byTool: Record<string, number> = {};
  for (const f of active) {
    bySeverity[f.severity] += 1;
    byTool[f.tool] = (byTool[f.tool] ?? 0) + 1;
  }

  let status: GateStatus = 'passed';
  if (blocking.length > 0) {
    status = 'failed';
  } else if (active.length > 0) {
    status = 'passed-with-issues';
  }

  return {
    status,
    threshold,
    blocking,
    summary: {
      total: findings.length,
      active: active.length,
      suppressed: findings.length - active.length,
      blocking: blocking.length,
      bySeverity,
      byTool,
    },
  };
}
