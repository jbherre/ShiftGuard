// Metric definitions of docs/METRICS.md as pure functions, shared by every consumer.
import { SEVERITIES, type Severity } from '../report/schema.js';

export type SeverityCounts = Record<Severity, number>;

export interface MetricFinding {
  status: 'active' | 'suppressed' | 'fixed';
  severity: Severity;
  tool: string;
  ruleId: string;
  title: string;
  firstSeen: string;
  fixedAt?: string;
  reopenedAt?: string;
}

export interface MetricScan {
  pipeline: string;
  buildId: number;
  generatedAt: string;
  bySeverity: SeverityCounts;
}

const DAY_MS = 86_400_000;

export const noFindings = (): SeverityCounts => ({
  critical: 0,
  high: 0,
  medium: 0,
  low: 0,
  info: 0,
});

export function countActive(findings: readonly MetricFinding[]): SeverityCounts {
  const counts = noFindings();
  for (const f of findings) if (f.status === 'active') counts[f.severity] += 1;
  return counts;
}

export interface TimeToFix {
  fixed: number;
  meanDays: number;
  p90Days: number;
}

/**
 * REM-1: fixedAt - firstSeen, or since it was reopened. Findings fixed before `since`, and those
 * fixed before ShiftGuard recorded the date, are left out.
 */
export function timeToFix(
  findings: readonly MetricFinding[],
  since: Date,
): Partial<Record<Severity, TimeToFix>> {
  const days = new Map<Severity, number[]>();
  for (const f of findings) {
    if (f.status !== 'fixed' || f.fixedAt === undefined) continue;
    const end = Date.parse(f.fixedAt);
    const start = Date.parse(f.reopenedAt ?? f.firstSeen);
    if (!(end >= since.getTime()) || !(end >= start)) continue;
    days.set(f.severity, [...(days.get(f.severity) ?? []), (end - start) / DAY_MS]);
  }
  const result: Partial<Record<Severity, TimeToFix>> = {};
  for (const [severity, values] of days) {
    values.sort((a, b) => a - b);
    result[severity] = {
      fixed: values.length,
      meanDays: values.reduce((sum, v) => sum + v, 0) / values.length,
      p90Days: values[Math.ceil(values.length * 0.9) - 1] ?? 0,
    };
  }
  return result;
}

/** Days to fix a finding, by severity (docs/METRICS.md, REM-1). Informational ones have none. */
export const TARGET_DAYS: Readonly<Record<Severity, number | undefined>> = {
  critical: 7,
  high: 30,
  medium: 90,
  low: 180,
  info: undefined,
};

/** When an active finding is due: it counts from the day it appeared, or came back. */
export function dueAt(
  f: Pick<MetricFinding, 'status' | 'severity' | 'firstSeen' | 'reopenedAt'>,
): string | undefined {
  const days = TARGET_DAYS[f.severity];
  const start = Date.parse(f.reopenedAt ?? f.firstSeen);
  if (f.status !== 'active' || days === undefined || Number.isNaN(start)) return undefined;
  return new Date(start + days * DAY_MS).toISOString();
}

export interface RuleCount {
  tool: string;
  ruleId: string;
  title: string;
  severity: Severity;
  count: number;
}

/** Rules with the most active findings; ties go to the most severe. */
export function topRules(findings: readonly MetricFinding[], limit: number): RuleCount[] {
  const rules = new Map<string, RuleCount>();
  for (const f of findings) {
    if (f.status !== 'active') continue;
    const id = `${f.tool}\n${f.ruleId}`;
    const rule = rules.get(id);
    if (rule === undefined) {
      const { tool, ruleId, title, severity } = f;
      rules.set(id, { tool, ruleId, title, severity, count: 1 });
    } else {
      rule.count += 1;
      if (bySeverity(f.severity, rule.severity) < 0) rule.severity = f.severity;
    }
  }
  return [...rules.values()]
    .sort((a, b) => b.count - a.count || bySeverity(a.severity, b.severity))
    .slice(0, limit);
}

/** Most severe first. */
export function bySeverity(a: Severity, b: Severity): number {
  return SEVERITIES.indexOf(a) - SEVERITIES.indexOf(b);
}

/**
 * Active findings at the end of each UTC day: the last scan of every pipeline up to that day,
 * added up. A pipeline that did not run keeps its last known state.
 */
export function dailyTrend(
  scans: readonly MetricScan[],
  until: Date,
  days: number,
): { day: string; counts: SeverityCounts }[] {
  const ordered = [...scans].sort((a, b) => a.buildId - b.buildId);
  const today = Math.floor(until.getTime() / DAY_MS);
  return Array.from({ length: days }, (_, i) => {
    const day = today - days + 1 + i;
    const latest = new Map<string, MetricScan>();
    for (const scan of ordered) {
      if (Date.parse(scan.generatedAt) < (day + 1) * DAY_MS) latest.set(scan.pipeline, scan);
    }
    const counts = noFindings();
    for (const scan of latest.values()) {
      for (const s of SEVERITIES) counts[s] += scan.bySeverity[s];
    }
    return { day: new Date(day * DAY_MS).toISOString().slice(0, 10), counts };
  });
}
