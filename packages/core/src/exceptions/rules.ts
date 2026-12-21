import type { ExceptionType } from '../model/finding.js';
import type { Severity } from '../severity/severity.js';

/**
 * Maximum lifetime of an exception, in days, by type and by the severity of the finding
 * it covers (docs/security/exception-management.md §4). The more severe, the shorter.
 */
export const MAX_EXCEPTION_DAYS: Readonly<
  Record<ExceptionType, Readonly<Record<Severity, number>>>
> = {
  'false-positive': { critical: 365, high: 365, medium: 365, low: 365, info: 365 },
  'remediation-pending': { critical: 14, high: 30, medium: 90, low: 180, info: 180 },
  'risk-acceptance': { critical: 30, high: 90, medium: 180, low: 365, info: 365 },
};

/** Exceptions inside this window are reported as "expiring soon". */
export const EXPIRING_SOON_DAYS = 14;

/** Tools whose findings can only be excepted as false positives (a real secret must be rotated). */
export const FALSE_POSITIVE_ONLY_TOOLS: readonly string[] = ['gitleaks'];
