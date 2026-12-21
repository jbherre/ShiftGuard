// Pure logic of the project hub: everything here works on already validated reports, so it is
// unit-tested without Azure DevOps.
import { SEVERITIES, type Report, type Severity } from './report.js';

/** One completed build of a pipeline with its ShiftGuard report. */
export interface PipelineRun {
  definitionId: number;
  definitionName: string;
  buildId: number;
  buildNumber: string;
  branch: string;
  finishTime: string;
  /** Link to the run in Azure DevOps (from the API, https only). */
  url?: string;
  report: Report;
}

export interface PipelineSummary {
  definitionId: number;
  definitionName: string;
  latest: PipelineRun;
  /** Newest first. */
  runs: PipelineRun[];
}

const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const THRESHOLD_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, none: -1 };

/** Groups runs by pipeline; the pipelines with the most blocking findings come first. */
export function groupByPipeline(runs: readonly PipelineRun[]): PipelineSummary[] {
  const byId = new Map<number, PipelineRun[]>();
  for (const run of runs) {
    const list = byId.get(run.definitionId) ?? [];
    list.push(run);
    byId.set(run.definitionId, list);
  }
  const summaries: PipelineSummary[] = [];
  for (const list of byId.values()) {
    const sorted = [...list].sort((a, b) => b.finishTime.localeCompare(a.finishTime));
    const latest = sorted[0];
    if (latest === undefined) continue;
    summaries.push({
      definitionId: latest.definitionId,
      definitionName: latest.definitionName,
      latest,
      runs: sorted,
    });
  }
  return summaries.sort(
    (a, b) =>
      b.latest.report.gate.blocking - a.latest.report.gate.blocking ||
      a.definitionName.localeCompare(b.definitionName),
  );
}

export interface TrendPoint {
  /** YYYY-MM-DD */
  day: string;
  counts: Record<Severity, number>;
  blocking: number;
}

const emptyCounts = (): Record<Severity, number> =>
  Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;

/**
 * Active findings by severity per day. For the whole project, each pipeline contributes its
 * latest report as of that day (carried forward), so a pipeline that did not run that day
 * still counts.
 */
export function trend(pipelines: readonly PipelineSummary[]): TrendPoint[] {
  const days = [
    ...new Set(pipelines.flatMap((p) => p.runs.map((r) => r.finishTime.slice(0, 10)))),
  ].sort();
  return days.map((day) => {
    const counts = emptyCounts();
    let blocking = 0;
    for (const p of pipelines) {
      // runs are newest first: the first one finished on or before this day.
      const asOf = p.runs.find((r) => r.finishTime.slice(0, 10) <= day);
      if (asOf === undefined) continue;
      for (const s of SEVERITIES) counts[s] += asOf.report.summary.bySeverity[s];
      blocking += asOf.report.gate.blocking;
    }
    return { day, counts, blocking };
  });
}

export type Threshold = 'critical' | 'high' | 'medium' | 'none';
export type Scope = 'all' | 'new';

export interface SimulationRow {
  definitionId: number;
  definitionName: string;
  current: { status: Report['gate']['status']; blocking: number };
  simulated: { status: Report['gate']['status']; blocking: number };
  /** Scope "new" needs pull request comparisons; reports without them count everything. */
  compared: boolean;
}

/** Re-evaluates the latest report of each pipeline with another threshold and scope. */
export function simulate(
  pipelines: readonly PipelineSummary[],
  threshold: Threshold,
  scope: Scope,
): SimulationRow[] {
  const limit = THRESHOLD_RANK[threshold] ?? -1;
  return pipelines.map((p) => {
    const { report } = p.latest;
    const active = report.findings.filter((f) => f.suppression === undefined);
    const blocking = active.filter(
      (f) => RANK[f.severity] <= limit && (scope === 'all' || f.introduced !== false),
    ).length;
    const toolFailed = report.tools.some((t) => t.status === 'failed');
    const status: Report['gate']['status'] =
      toolFailed || blocking > 0 ? 'failed' : active.length > 0 ? 'passed-with-issues' : 'passed';
    return {
      definitionId: p.definitionId,
      definitionName: p.definitionName,
      current: { status: report.gate.status, blocking: report.gate.blocking },
      simulated: { status, blocking },
      compared: report.comparison !== undefined,
    };
  });
}

export interface FreshnessRow {
  definitionId: number;
  definitionName: string;
  /** Version each scanner had in the latest run; undefined when it did not run. */
  versions: Record<string, string | undefined>;
  outdated: string[];
}

/** Compares the scanner versions of each pipeline's latest run with the pinned versions. */
export function freshness(
  pipelines: readonly PipelineSummary[],
  pinned: Readonly<Record<string, string>>,
): FreshnessRow[] {
  return pipelines.map((p) => {
    const versions: Record<string, string | undefined> = {};
    const outdated: string[] = [];
    for (const tool of Object.keys(pinned)) {
      const run = p.latest.report.tools.find((t) => t.name === tool && t.status !== 'skipped');
      versions[tool] = run?.version;
      const want = pinned[tool];
      if (
        run?.version !== undefined &&
        want !== undefined &&
        compareVersions(run.version, want) < 0
      ) {
        outdated.push(tool);
      }
    }
    return { definitionId: p.definitionId, definitionName: p.definitionName, versions, outdated };
  });
}

/** Numeric x.y.z comparison; anything unparsable compares as equal (never flags by mistake). */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): number[] | undefined => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
    return m === null ? undefined : [Number(m[1]), Number(m[2]), Number(m[3])];
  };
  const x = parse(a);
  const y = parse(b);
  if (x === undefined || y === undefined) return 0;
  for (let i = 0; i < 3; i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export interface CweEntry {
  id: string;
  name: string;
  findings: number;
  pipelines: number;
  mitreUrl: string;
  /** OWASP Cheat Sheet for the weakness, when there is a well-known one. */
  owaspUrl?: string;
}

const OWASP = 'https://cheatsheetseries.owasp.org/cheatsheets/';
/** Common weaknesses: name and the OWASP Cheat Sheet that teaches how to avoid them. */
const CWE_GUIDE: Record<number, { name: string; sheet?: string }> = {
  22: { name: 'Path traversal', sheet: 'Input_Validation_Cheat_Sheet' },
  78: { name: 'OS command injection', sheet: 'OS_Command_Injection_Defense_Cheat_Sheet' },
  79: { name: 'Cross-site scripting', sheet: 'Cross_Site_Scripting_Prevention_Cheat_Sheet' },
  89: { name: 'SQL injection', sheet: 'SQL_Injection_Prevention_Cheat_Sheet' },
  94: { name: 'Code injection', sheet: 'Injection_Prevention_Cheat_Sheet' },
  95: { name: 'Eval injection', sheet: 'Injection_Prevention_Cheat_Sheet' },
  209: { name: 'Error message information exposure', sheet: 'Error_Handling_Cheat_Sheet' },
  250: { name: 'Execution with unnecessary privileges', sheet: 'Docker_Security_Cheat_Sheet' },
  295: { name: 'Improper certificate validation', sheet: 'Transport_Layer_Security_Cheat_Sheet' },
  312: {
    name: 'Cleartext storage of sensitive information',
    sheet: 'Secrets_Management_Cheat_Sheet',
  },
  319: { name: 'Cleartext transmission', sheet: 'Transport_Layer_Security_Cheat_Sheet' },
  327: { name: 'Broken or risky cryptography', sheet: 'Cryptographic_Storage_Cheat_Sheet' },
  328: { name: 'Weak hash', sheet: 'Password_Storage_Cheat_Sheet' },
  352: {
    name: 'Cross-site request forgery',
    sheet: 'Cross-Site_Request_Forgery_Prevention_Cheat_Sheet',
  },
  494: {
    name: 'Download of code without integrity check',
    sheet: 'Software_Supply_Chain_Security_Cheat_Sheet',
  },
  502: { name: 'Deserialization of untrusted data', sheet: 'Deserialization_Cheat_Sheet' },
  522: { name: 'Insufficiently protected credentials', sheet: 'Secrets_Management_Cheat_Sheet' },
  532: { name: 'Sensitive information in logs', sheet: 'Logging_Cheat_Sheet' },
  601: { name: 'Open redirect', sheet: 'Unvalidated_Redirects_and_Forwards_Cheat_Sheet' },
  611: { name: 'XML external entities', sheet: 'XML_External_Entity_Prevention_Cheat_Sheet' },
  798: { name: 'Hard-coded credentials', sheet: 'Secrets_Management_Cheat_Sheet' },
  829: {
    name: 'Inclusion from an untrusted source',
    sheet: 'Software_Supply_Chain_Security_Cheat_Sheet',
  },
  918: {
    name: 'Server-side request forgery',
    sheet: 'Server_Side_Request_Forgery_Prevention_Cheat_Sheet',
  },
  1333: { name: 'Inefficient regular expression (ReDoS)', sheet: 'Input_Validation_Cheat_Sheet' },
};

/** Most frequent weaknesses across the latest report of each pipeline (active findings). */
export function topCwes(pipelines: readonly PipelineSummary[], limit = 10): CweEntry[] {
  const findings = new Map<string, number>();
  const where = new Map<string, Set<number>>();
  for (const p of pipelines) {
    for (const f of p.latest.report.findings) {
      if (f.suppression !== undefined) continue;
      for (const id of f.cwe ?? []) {
        findings.set(id, (findings.get(id) ?? 0) + 1);
        const set = where.get(id) ?? new Set<number>();
        set.add(p.definitionId);
        where.set(id, set);
      }
    }
  }
  return [...findings.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([id, count]) => {
      const n = Number(id.slice(4));
      const guide = CWE_GUIDE[n];
      return {
        id,
        name: guide?.name ?? id,
        findings: count,
        pipelines: where.get(id)?.size ?? 0,
        mitreUrl: `https://cwe.mitre.org/data/definitions/${String(n)}.html`,
        ...(guide?.sheet === undefined ? {} : { owaspUrl: `${OWASP}${guide.sheet}.html` }),
      };
    });
}
