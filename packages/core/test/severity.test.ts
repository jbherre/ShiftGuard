import { describe, expect, it } from 'vitest';
import {
  compareSeverity,
  isFailThreshold,
  isSeverity,
  meetsThreshold,
  severityFromSarifLevel,
  severityFromScore,
  type Severity,
} from '../src/index.js';

describe('severityFromScore', () => {
  it.each([
    [10, 'critical'],
    [9, 'critical'],
    [8.9, 'high'],
    [7, 'high'],
    [6.9, 'medium'],
    [4, 'medium'],
    [3.9, 'low'],
    [0.1, 'low'],
    [0, 'info'],
  ] as const)('maps %s to %s', (score, expected) => {
    expect(severityFromScore(score)).toBe(expected);
  });

  it.each([-1, 10.1, Number.NaN, Number.POSITIVE_INFINITY])('rejects invalid score %s', (score) => {
    expect(severityFromScore(score)).toBeUndefined();
  });
});

describe('severityFromSarifLevel', () => {
  it.each([
    ['error', 'high'],
    ['warning', 'medium'],
    ['note', 'low'],
    ['none', 'info'],
    [undefined, 'info'],
  ] as const)('maps %s to %s', (level, expected) => {
    expect(severityFromSarifLevel(level)).toBe(expected);
  });
});

describe('meetsThreshold', () => {
  it('blocks at or above the threshold', () => {
    expect(meetsThreshold('critical', 'high')).toBe(true);
    expect(meetsThreshold('high', 'high')).toBe(true);
    expect(meetsThreshold('medium', 'high')).toBe(false);
  });

  it('never blocks in report-only mode', () => {
    expect(meetsThreshold('critical', 'none')).toBe(false);
  });
});

describe('compareSeverity', () => {
  it('sorts most severe first', () => {
    const list: Severity[] = ['low', 'critical', 'info', 'medium', 'high'];
    expect([...list].sort(compareSeverity)).toEqual(['critical', 'high', 'medium', 'low', 'info']);
  });
});

describe('type guards', () => {
  it('validates untrusted strings', () => {
    expect(isSeverity('high')).toBe(true);
    expect(isSeverity('HIGH')).toBe(false);
    expect(isSeverity(3)).toBe(false);
    expect(isFailThreshold('none')).toBe(true);
    expect(isFailThreshold('low')).toBe(false);
  });
});
