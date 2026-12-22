// What the gate says, without drawing anything: tested as plain functions.
import type { Fix, GateCells } from '@shiftguard/core/fixes';
import type { Severity } from '@shiftguard/core/report-schema';

/** One lane of the gate: a pipeline, a file or a fix. */
export interface Lane extends GateCells {
  id: string;
  label: string;
  sub?: string | undefined;
  /** Active findings that stop the build, and all active ones. */
  blocking: number;
  total: number;
  /** The gate is closed for another reason: a scanner did not finish. */
  scannerFailed?: boolean | undefined;
}

export type LaneStatus = 'stopped' | 'warns' | 'passes';
export type Chosen = ReadonlySet<string>;
export const NOTHING: Chosen = new Set<string>();

/** Findings left in a lane once the chosen fixes are applied. */
export function remaining(lane: Lane, chosen: Chosen): { blocking: number; total: number } {
  let { blocking, total } = lane;
  for (const key of chosen) {
    const closed = Object.hasOwn(lane.closes, key) ? lane.closes[key] : undefined;
    blocking -= closed?.blocking ?? 0;
    total -= closed?.total ?? 0;
  }
  return { blocking, total };
}

export function statusOf(lane: Lane, chosen: Chosen = NOTHING): LaneStatus {
  const left = remaining(lane, chosen);
  // Upgrading a package does not make a failed scanner finish.
  if (left.blocking > 0 || lane.scannerFailed === true) return 'stopped';
  return left.total > 0 ? 'warns' : 'passes';
}

export interface PlanResult {
  /** Lanes that were stopped and would not be any more. */
  opened: Lane[];
  /** Whether something was stopped before planning, and whether something still is. */
  wasStopped: boolean;
  isStopped: boolean;
  closed: number;
}

export function planResult(lanes: readonly Lane[], chosen: Chosen): PlanResult {
  const before = lanes.filter((l) => statusOf(l) === 'stopped');
  const after = before.filter((l) => statusOf(l, chosen) === 'stopped');
  return {
    opened: before.filter((l) => !after.includes(l)),
    wasStopped: before.length > 0,
    isStopped: after.length > 0,
    closed: lanes.reduce((sum, l) => sum + l.total - remaining(l, chosen).total, 0),
  };
}

/** A finding as the tables and the panel show it, from the API or from a build report. */
export interface FindingView {
  id: string;
  severity: Severity;
  status: 'active' | 'suppressed' | 'fixed';
  blocks: boolean;
  tool: string;
  ruleId: string;
  title: string;
  pipeline?: string | undefined;
  repository?: string | undefined;
  /** Its line in the scanned commit. */
  codeUrl?: string | undefined;
  file?: string | undefined;
  startLine?: number | undefined;
  cve?: string | undefined;
  packageName?: string | undefined;
  installedVersion?: string | undefined;
  fixedVersion?: string | undefined;
  firstSeen?: string | undefined;
  lastSeen?: string | undefined;
  reopenedAt?: string | undefined;
  fixedAt?: string | undefined;
  dueAt?: string | undefined;
  exceptionUntil?: string | undefined;
  /** Only pull requests: the target branch did not have it. */
  introduced?: boolean | undefined;
}

export interface FixGroup {
  fix: Fix;
  total: number;
  blocking: number;
  bySeverity: Record<Severity, number>;
  items: FindingView[];
}

/** Scanners repeat the package in the title ("nodejs-minimist: ..."), next to its name. */
export function shortTitle(title: string, packageName?: string): string {
  if (packageName === undefined) return title;
  const at = title.indexOf(': ');
  if (at === -1) return title;
  const plain = (s: string) => s.toLowerCase().replace(/[^\w-]/g, '');
  const prefix = plain(title.slice(0, at)).replace(/^(?:nodejs|python)-/, '');
  const rest = title.slice(at + 2).trim();
  if (rest === '' || prefix !== plain(packageName)) return title;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Round axis marks: 1, 2 or 5 times a power of ten, about `count` of them up to `max`. */
export function ticks(max: number, count = 3): number[] {
  if (max <= 0) return [];
  const rough = max / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, ([1, 2, 5, 10].find((m) => m * power >= rough) ?? 10) * power);
  const marks: number[] = [];
  for (let v = step; v <= max; v += step) marks.push(v);
  return marks;
}

/** The result a report or a scan carries, in the words of the gate. */
export function statusOfGate(status: string): LaneStatus {
  if (status === 'failed') return 'stopped';
  return status === 'passed-with-issues' ? 'warns' : 'passes';
}
