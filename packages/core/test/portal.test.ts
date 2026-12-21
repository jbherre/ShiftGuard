import { describe, expect, it } from 'vitest';
import { can, parseRoles } from '../src/access/roles.js';
import {
  countActive,
  dailyTrend,
  noFindings,
  timeToFix,
  topRules,
  type MetricFinding,
} from '../src/metrics/posture.js';

const finding = (patch: Partial<MetricFinding> = {}): MetricFinding => ({
  status: 'active',
  severity: 'high',
  tool: 'trivy',
  ruleId: 'CVE-1',
  title: 'A vulnerability',
  firstSeen: '2026-12-01T00:00:00.000Z',
  ...patch,
});

describe('roles', () => {
  it('keeps known roles and grants nothing to others', () => {
    expect(parseRoles(['Admin', 'root', 'Viewer'])).toEqual(['Viewer', 'Admin']);
    expect(parseRoles('Admin')).toEqual([]);
    expect(can(['Viewer'], 'posture:read')).toBe(true);
    expect(can([], 'posture:read')).toBe(false);
  });
});

describe('posture metrics', () => {
  it('counts active findings only', () => {
    const counts = countActive([
      finding(),
      finding({ status: 'fixed' }),
      finding({ severity: 'low' }),
    ]);
    expect(counts).toEqual({ ...noFindings(), high: 1, low: 1 });
  });

  it('measures time to fix from the last reopening, within the period', () => {
    const fixed = (firstSeen: string, fixedAt: string, more: Partial<MetricFinding> = {}) =>
      finding({ status: 'fixed', firstSeen, fixedAt, ...more });
    const result = timeToFix(
      [
        fixed('2026-12-01T00:00:00Z', '2026-12-03T00:00:00Z'),
        fixed('2026-12-01T00:00:00Z', '2026-12-11T00:00:00Z', {
          reopenedAt: '2026-12-07T00:00:00Z',
        }),
        fixed('2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'),
        fixed('not a date', '2026-12-03T00:00:00Z'),
        finding({ status: 'fixed' }),
        finding(),
      ],
      new Date('2026-11-21T00:00:00Z'),
    );
    expect(result).toEqual({ high: { fixed: 2, meanDays: 3, p90Days: 4 } });
  });

  it('ranks rules by count, then severity', () => {
    const rules = topRules(
      [
        finding({ ruleId: 'B', severity: 'low' }),
        finding({ ruleId: 'A', severity: 'medium' }),
        finding({ ruleId: 'A', severity: 'critical' }),
        finding({ ruleId: 'C', severity: 'high' }),
        finding({ ruleId: 'D', status: 'suppressed' }),
      ],
      3,
    );
    expect(rules.map((r) => [r.ruleId, r.count, r.severity])).toEqual([
      ['A', 2, 'critical'],
      ['C', 1, 'high'],
      ['B', 1, 'low'],
    ]);
  });

  it('carries the last scan of each pipeline forward', () => {
    const scan = (pipeline: string, buildId: number, generatedAt: string, high: number) => ({
      pipeline,
      buildId,
      generatedAt,
      bySeverity: { ...noFindings(), high },
    });
    const trend = dailyTrend(
      [
        scan('a', 3, '2026-12-20T10:00:00Z', 1),
        scan('a', 1, '2026-12-19T10:00:00Z', 5),
        scan('b', 2, '2026-12-19T23:59:00Z', 2),
      ],
      new Date('2026-12-21T12:00:00Z'),
      4,
    );
    expect(trend.map((t) => [t.day, t.counts.high])).toEqual([
      ['2026-12-18', 0],
      ['2026-12-19', 7],
      ['2026-12-20', 3],
      ['2026-12-21', 3],
    ]);
  });
});
