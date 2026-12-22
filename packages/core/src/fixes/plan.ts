// Groups findings by the single change that closes them, so a person sees "upgrade Django" once
// instead of forty CVEs. Pure: the portal API, the build tab and the hub share this result.
import { SEVERITIES, type Severity } from '../report/schema.js';
import { isFixedIn, isPrerelease, parseFixedVersions, upgradesFrom } from './versions.js';

export * from './versions.js';

/** The part of a finding that decides which change closes it. */
export interface PlanFinding {
  fingerprint: string;
  pipeline?: string | undefined;
  /** Where the code lives. With it, one change counts once for all the pipelines that scan it. */
  repository?: string | undefined;
  tool: string;
  ruleId: string;
  title: string;
  severity: Severity;
  file?: string | undefined;
  packageName?: string | undefined;
  installedVersion?: string | undefined;
  fixedVersion?: string | undefined;
}

/** What kind of change it is, so the interface can name it. */
export type FixKind = 'package' | 'config' | 'secret' | 'code';

export interface Fix {
  key: string;
  kind: FixKind;
  pipeline?: string;
  /** Package name, or the file to change. */
  name: string;
  from?: string;
  /** Lowest stable version that closes everything it can. Missing: nothing published yet. */
  to?: string;
  total: number;
  /** Findings this change closes. */
  closes: number;
  /** Of those it closes, how many stop the build. */
  unblocks: number;
  bySeverity: Record<Severity, number>;
}

export function fixKind(f: Pick<PlanFinding, 'tool' | 'packageName'>): FixKind {
  if (f.packageName !== undefined) return 'package';
  if (f.tool === 'gitleaks') return 'secret';
  return f.tool === 'opengrep' ? 'code' : 'config';
}

export function fixKey(f: PlanFinding): string {
  const kind = fixKind(f);
  const what =
    kind === 'package' ? [f.packageName, f.installedVersion ?? ''] : [f.file ?? `rule ${f.ruleId}`];
  return [f.repository ?? f.pipeline ?? '', kind, ...what].join('|');
}

/** Whether applying the fix (its target version) closes this finding of its group. */
export function closedBy(fix: Pick<Fix, 'kind' | 'to'>, f: PlanFinding): boolean {
  if (fix.kind !== 'package') return true;
  return fix.to !== undefined && isFixedIn(fix.to, parseFixedVersions(f.fixedVersion));
}

/** Stable releases when there is one; a beta only when nothing else fixes it. */
function targetVersion(findings: readonly PlanFinding[]): string | undefined {
  const lists = findings.map((f) => parseFixedVersions(f.fixedVersion)).filter((l) => l.length > 0);
  const all = parseFixedVersions(
    findings.flatMap((f) => upgradesFrom(f.installedVersion, f.fixedVersion)).join(','),
  );
  const stable = all.filter((v) => !isPrerelease(v));
  const candidates = stable.length > 0 ? stable : all;
  return candidates.find((v) => lists.every((l) => isFixedIn(v, l))) ?? candidates.at(-1);
}

/** Fixes ordered by how much they unblock, then by how many findings they close. */
export function planFixes<T extends PlanFinding>(
  findings: readonly T[],
  blocks: (finding: T) => boolean,
): Fix[] {
  const groups = new Map<string, T[]>();
  for (const f of findings) {
    const key = fixKey(f);
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [f]);
    else list.push(f);
  }
  const fixes: Fix[] = [];
  for (const [key, list] of groups) {
    const first = list[0];
    if (first === undefined) continue;
    const kind = fixKind(first);
    const to = kind === 'package' ? targetVersion(list) : undefined;
    const closed = list.filter((f) => closedBy({ kind, ...(to === undefined ? {} : { to }) }, f));
    const bySeverity = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Fix['bySeverity'];
    for (const f of list) bySeverity[f.severity] += 1;
    fixes.push({
      key,
      kind,
      ...(first.pipeline === undefined ? {} : { pipeline: first.pipeline }),
      name: first.packageName ?? first.file ?? first.ruleId,
      ...(first.installedVersion === undefined ? {} : { from: first.installedVersion }),
      ...(to === undefined ? {} : { to }),
      total: list.length,
      closes: closed.length,
      unblocks: closed.filter(blocks).length,
      bySeverity,
    });
  }
  return fixes.sort(
    (a, b) => b.unblocks - a.unblocks || b.closes - a.closes || a.key.localeCompare(b.key),
  );
}

/** One finding as a cell of the gate: enough to draw it, name it and link to it. */
export interface GateCell {
  id: string;
  severity: Severity;
  blocks: boolean;
  title: string;
  ruleId: string;
  /** Key of the fix it belongs to, even when that fix does not close it. */
  group: string;
  /** Key of the fix that closes it. Missing when no published version does. */
  fix?: string;
}

export interface GateCells {
  cells: GateCell[];
  /** Findings not drawn, so a very large pipeline does not freeze the page. */
  hidden: { blocking: number; passing: number };
  /** What each fix closes in this lane, hidden findings included. */
  closes: Record<string, { blocking: number; total: number }>;
}

/** The most severe findings as cells, at most `limit` on each side of the gate. */
export function gateCells<T extends PlanFinding>(
  findings: readonly T[],
  blocks: (finding: T) => boolean,
  fixes: readonly Fix[],
  limit = 120,
): GateCells {
  const byKey = new Map(fixes.map((f) => [f.key, f]));
  const cells = [...findings]
    .sort(
      (a, b) =>
        SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
        fixKey(a).localeCompare(fixKey(b)) ||
        a.fingerprint.localeCompare(b.fingerprint),
    )
    .map((f): GateCell => {
      const group = fixKey(f);
      const fix = byKey.get(group);
      return {
        id: f.fingerprint,
        severity: f.severity,
        blocks: blocks(f),
        title: f.title,
        ruleId: f.ruleId,
        group,
        ...(fix !== undefined && closedBy(fix, f) ? { fix: fix.key } : {}),
      };
    });
  const closes = new Map<string, { blocking: number; total: number }>();
  for (const { fix, blocks: stops } of cells) {
    if (fix === undefined) continue;
    const sum = closes.get(fix) ?? { blocking: 0, total: 0 };
    closes.set(fix, { blocking: sum.blocking + Number(stops), total: sum.total + 1 });
  }
  const stop = cells.filter((c) => c.blocks);
  const pass = cells.filter((c) => !c.blocks);
  return {
    cells: [...stop.slice(0, limit), ...pass.slice(0, limit)],
    hidden: {
      blocking: Math.max(0, stop.length - limit),
      passing: Math.max(0, pass.length - limit),
    },
    closes: Object.fromEntries(closes),
  };
}
