import { describe, expect, it } from 'vitest';
import {
  closedBy,
  compareVersions,
  fixKind,
  gateCells,
  isFixedIn,
  isPrerelease,
  parseFixedVersions,
  planFixes,
  upgradesFrom,
  type PlanFinding,
} from '../src/fixes/plan.js';
import { dueAt } from '../src/metrics/posture.js';

let n = 0;
const finding = (patch: Partial<PlanFinding> = {}): PlanFinding => ({
  fingerprint: String((n += 1)).padStart(32, '0'),
  tool: 'trivy',
  ruleId: `CVE-${String(n)}`,
  title: 'Problem',
  severity: 'high',
  ...patch,
});
const django = (fixedVersion?: string, patch: Partial<PlanFinding> = {}) =>
  finding({ packageName: 'Django', installedVersion: '2.2.0', fixedVersion, ...patch });
const blocks = (f: PlanFinding) => f.severity === 'critical' || f.severity === 'high';

describe('compareVersions', () => {
  it.each([
    ['1.10.0', '1.9.0'],
    ['1.0.1', '1.0'],
    ['2.0.0', '2.0.0-beta.3'],
    ['2.0.0-rc.1', '2.0.0-beta.3'],
    ['v1.2.4', '1.2.3'],
    ['1.1.1n-0+deb11u4', '1.1.1k-1'],
    ['9.4p1', '9.4'],
    ['1.0.1', '1.0-rc1'],
  ])('%s is newer than %s', (newer, older) => {
    expect(compareVersions(newer, older)).toBeGreaterThan(0);
    expect(compareVersions(older, newer)).toBeLessThan(0);
  });

  it('treats missing zeros, the v prefix and build metadata as equal', () => {
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('v3.1.0+build5', '3.1.0')).toBe(0);
  });

  it('recognizes prereleases', () => {
    expect(isPrerelease('5.0.0-beta.1')).toBe(true);
    expect(isPrerelease('9.4p1')).toBe(false);
  });
});

describe('upgrade advice', () => {
  it('sorts the fixed versions and never proposes a downgrade', () => {
    expect(upgradesFrom('3.0.0', '4.0.4, 2.2.28,3.2.13')).toEqual(['3.2.13', '4.0.4']);
    expect(upgradesFrom(undefined, '2.0, 1.0')).toEqual(['1.0', '2.0']);
    expect(parseFixedVersions(undefined)).toEqual([]);
  });

  it('accepts a fix of the same branch, not one of an older branch', () => {
    const fixed = parseFixedVersions('2.2.28, 3.2.13, 4.0.4');
    expect(isFixedIn('2.2.28', fixed)).toBe(true);
    expect(isFixedIn('3.1.0', fixed)).toBe(false);
    expect(isFixedIn('4.1.0', fixed)).toBe(true);
    expect(isFixedIn('9.9.9', [])).toBe(false);
  });
});

describe('planFixes', () => {
  it('chooses the lowest version that closes every finding of the package', () => {
    const [fix] = planFixes([django('2.2.10, 3.0.3'), django('2.2.28, 3.2.13')], blocks);
    expect(fix).toMatchObject({ kind: 'package', name: 'Django', from: '2.2.0', to: '2.2.28' });
    expect(fix).toMatchObject({ total: 2, closes: 2, unblocks: 2 });
  });

  it('prefers a stable release and counts what stays open', () => {
    const list = [django('3.0.0-beta.1, 2.2.5'), django(undefined, { severity: 'medium' })];
    const [fix] = planFixes(list, blocks);
    expect(fix).toMatchObject({ to: '2.2.5', total: 2, closes: 1, unblocks: 1 });
  });

  it('proposes a beta only when nothing else fixes it', () => {
    expect(planFixes([django('3.0.0-beta.1')], blocks)[0]?.to).toBe('3.0.0-beta.1');
  });

  it('does not claim that a package without a published fix can be closed', () => {
    const list = [django()];
    const fixes = planFixes(list, blocks);
    expect(fixes[0]).toMatchObject({ closes: 0, unblocks: 0 });
    expect(fixes[0]?.to).toBeUndefined();
    expect(gateCells(list, blocks, fixes).cells[0]?.fix).toBeUndefined();
  });

  it('groups configuration, code and secrets by file, and keeps pipelines apart', () => {
    const list = [
      finding({ tool: 'checkov', file: 'main.tf', pipeline: 'a' }),
      finding({ tool: 'checkov', file: 'main.tf', pipeline: 'a', severity: 'low' }),
      finding({ tool: 'checkov', file: 'main.tf', pipeline: 'b' }),
      finding({ tool: 'gitleaks', file: '.env', pipeline: 'a', severity: 'low' }),
      finding({ tool: 'opengrep', pipeline: 'a', severity: 'low' }),
    ];
    const fixes = planFixes(list, blocks);
    expect(fixes.map((f) => [f.pipeline, f.kind, f.closes])).toEqual([
      ['a', 'config', 2],
      ['b', 'config', 1],
      ['a', 'code', 1],
      ['a', 'secret', 1],
    ]);
    expect(fixes[0]?.bySeverity).toMatchObject({ high: 1, low: 1 });
    expect(fixKind({ tool: 'trivy' })).toBe('config');
    expect(closedBy({ kind: 'config' }, finding())).toBe(true);
  });
});

describe('gateCells', () => {
  it('draws the most severe first and counts what it leaves out', () => {
    const list = [
      ...Array.from({ length: 5 }, () => django('2.2.5')),
      finding({ severity: 'critical', tool: 'checkov', file: 'a.tf' }),
      finding({ severity: 'low', tool: 'checkov', file: 'a.tf' }),
    ];
    const { cells, hidden, closes } = gateCells(list, blocks, planFixes(list, blocks), 3);
    expect(cells.map((c) => c.severity)).toEqual(['critical', 'high', 'high', 'low']);
    expect(cells[1]?.fix).toBe('|package|Django|2.2.0');
    expect(hidden).toEqual({ blocking: 3, passing: 0 });
    expect(closes['|package|Django|2.2.0']).toEqual({ blocking: 5, total: 5 });
  });
});

describe('dueAt', () => {
  const base = {
    status: 'active',
    severity: 'critical',
    firstSeen: '2026-12-01T00:00:00Z',
  } as const;
  it('adds the target of its severity to the day it appeared or came back', () => {
    expect(dueAt(base)).toBe('2026-12-08T00:00:00.000Z');
    expect(dueAt({ ...base, reopenedAt: '2026-12-10T00:00:00Z' })).toBe('2026-12-17T00:00:00.000Z');
  });
  it('has no due date when it is fixed, informational or has no valid date', () => {
    expect(dueAt({ ...base, status: 'fixed' })).toBeUndefined();
    expect(dueAt({ ...base, severity: 'info' })).toBeUndefined();
    expect(dueAt({ ...base, firstSeen: 'x' })).toBeUndefined();
  });
});
