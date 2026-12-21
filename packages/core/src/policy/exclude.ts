import { minimatch } from 'minimatch';
import type { Finding } from '../model/finding.js';

/** Removes findings whose file matches any exclude glob from shiftguard.yml. */
export function filterExcluded(
  findings: readonly Finding[],
  patterns: readonly string[],
): { kept: Finding[]; excluded: number } {
  if (patterns.length === 0) {
    return { kept: [...findings], excluded: 0 };
  }
  const kept = findings.filter((f) => {
    const file = f.file;
    return file === undefined || !patterns.some((p) => minimatch(file, p, { dot: true }));
  });
  return { kept, excluded: findings.length - kept.length };
}
