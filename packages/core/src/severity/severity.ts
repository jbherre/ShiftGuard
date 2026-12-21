/**
 * Normalized severity scale used across ShiftGuard.
 * Every scanner's output is mapped onto these five levels so the gate,
 * the UI and AWS Security Hub all speak the same language.
 */
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Gate threshold: a severity, or `none` for report-only mode. */
export const FAIL_THRESHOLDS = ['critical', 'high', 'medium', 'none'] as const;
export type FailThreshold = (typeof FAIL_THRESHOLDS)[number];

const RANK: Readonly<Record<Severity, number>> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

export function isSeverity(value: unknown): value is Severity {
  return typeof value === 'string' && (SEVERITIES as readonly string[]).includes(value);
}

export function isFailThreshold(value: unknown): value is FailThreshold {
  return typeof value === 'string' && (FAIL_THRESHOLDS as readonly string[]).includes(value);
}

/** Sort comparator: most severe first. */
export function compareSeverity(a: Severity, b: Severity): number {
  return RANK[b] - RANK[a];
}

/** True when `severity` is at or above `threshold`. `none` never matches. */
export function meetsThreshold(severity: Severity, threshold: FailThreshold): boolean {
  if (threshold === 'none') {
    return false;
  }
  return RANK[severity] >= RANK[threshold];
}

/**
 * Maps a numeric score (CVSS-like, as in SARIF `security-severity`) to a severity,
 * using the CVSS v3/v4 qualitative bands. Returns undefined for invalid input
 * so callers can fall back to another signal.
 */
export function severityFromScore(score: number): Severity | undefined {
  if (!Number.isFinite(score) || score < 0 || score > 10) {
    return undefined;
  }
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  if (score > 0) return 'low';
  return 'info';
}

/** SARIF `level` fallback when a result carries no score. */
export function severityFromSarifLevel(level: string | undefined): Severity {
  switch (level) {
    case 'error':
      return 'high';
    case 'warning':
      return 'medium';
    case 'note':
      return 'low';
    default:
      return 'info';
  }
}
