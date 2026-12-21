import type { Finding } from '../model/finding.js';
import { meetsThreshold, type FailThreshold } from '../severity/severity.js';

/** The target branch's latest report, reduced to what the comparison needs. */
export interface Baseline {
  buildId: number;
  branch: string;
  generatedAt: string;
  /** Fingerprints of every finding in that report, suppressed ones included. */
  fingerprints: ReadonlySet<string>;
}

export interface Comparison {
  baseline: { buildId: number; branch: string; generatedAt: string };
  /** Active findings the target branch did not have. */
  new: number;
  /** New findings at or above the threshold. */
  newBlocking: number;
  /** Findings the target branch had that are gone here. */
  fixed: number;
}

/**
 * Marks each finding as introduced or pre-existing by fingerprint. Fingerprints survive line
 * moves (they use the package, the scanner's own fingerprint or the code snippet).
 */
export function compareWithBaseline(
  findings: readonly Finding[],
  baseline: Baseline,
  threshold: FailThreshold,
): { findings: Finding[]; comparison: Comparison } {
  const marked = findings.map((f) => ({
    ...f,
    introduced: !baseline.fingerprints.has(f.fingerprint),
  }));
  const current = new Set(findings.map((f) => f.fingerprint));
  const fresh = marked.filter((f) => f.introduced && f.suppression === undefined);
  let fixed = 0;
  for (const fp of baseline.fingerprints) if (!current.has(fp)) fixed += 1;
  return {
    findings: marked,
    comparison: {
      baseline: {
        buildId: baseline.buildId,
        branch: baseline.branch,
        generatedAt: baseline.generatedAt,
      },
      new: fresh.length,
      newBlocking: fresh.filter((f) => meetsThreshold(f.severity, threshold)).length,
      fixed,
    },
  };
}

const FINGERPRINT = /^[a-f0-9]{32}$/;

/**
 * Reads fingerprints from a published report (untrusted JSON: only well-formed fingerprints
 * are kept). Returns undefined when it is not a ShiftGuard report.
 */
export function baselineFingerprints(report: unknown): Set<string> | undefined {
  if (typeof report !== 'object' || report === null) return undefined;
  const { schemaVersion, findings } = report as { schemaVersion?: unknown; findings?: unknown };
  if (schemaVersion !== 1 || !Array.isArray(findings)) return undefined;
  const out = new Set<string>();
  for (const f of findings as unknown[]) {
    const fp = (f as { fingerprint?: unknown } | null)?.fingerprint;
    if (typeof fp === 'string' && FINGERPRINT.test(fp)) out.add(fp);
  }
  return out;
}
