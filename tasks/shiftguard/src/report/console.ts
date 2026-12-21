import { SEVERITIES, type ScanReport } from '@shiftguard/core';

const COLOR: Record<string, string> = {
  critical: '\u001b[1;31m',
  high: '\u001b[31m',
  medium: '\u001b[33m',
  low: '\u001b[36m',
  info: '\u001b[37m',
};
const RESET = '\u001b[0m';

/** Compact, colored table printed at the end of the task log. */
export function renderConsoleSummary(report: ScanReport): string {
  const { summary, gate } = report;
  const header = SEVERITIES.map((s) => s.toUpperCase().padEnd(9)).join('');
  const values = SEVERITIES.map(
    (s) => `${COLOR[s] ?? ''}${String(summary.bySeverity[s]).padEnd(9)}${RESET}`,
  ).join('');
  const verdict =
    gate.status === 'failed'
      ? `\u001b[1;31mFAILED\u001b[0m`
      : gate.status === 'passed-with-issues'
        ? `\u001b[33mPASSED WITH ISSUES\u001b[0m`
        : `\u001b[32mPASSED\u001b[0m`;
  return [
    '',
    '──────────────── ShiftGuard ────────────────',
    header,
    values,
    `Suppressed: ${String(summary.suppressed)}   Excluded: ${String(summary.excluded)}   Blocking (>= ${gate.threshold}): ${String(gate.blocking)}`,
    `Gate: ${verdict}`,
    '─────────────────────────────────────────────',
  ].join('\n');
}
