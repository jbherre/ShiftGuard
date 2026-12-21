import { describe, expect, it } from 'vitest';
import {
  planResult,
  remaining,
  shortTitle,
  statusOf,
  statusOfGate,
  ticks,
  type Lane,
} from '../src/gate.js';

const lane = (patch: Partial<Lane> = {}): Lane => ({
  id: 'a',
  label: 'a',
  cells: [],
  hidden: { blocking: 0, passing: 0 },
  closes: { django: { blocking: 2, total: 5 }, qs: { blocking: 1, total: 1 } },
  blocking: 3,
  total: 8,
  ...patch,
});

describe('a lane under a plan', () => {
  it('opens only when nothing that stops is left', () => {
    expect(statusOf(lane())).toBe('stopped');
    expect(statusOf(lane(), new Set(['django']))).toBe('stopped');
    expect(statusOf(lane(), new Set(['django', 'qs']))).toBe('warns');
    expect(remaining(lane(), new Set(['django', 'other']))).toEqual({ blocking: 1, total: 3 });
    expect(statusOf(lane({ blocking: 0, total: 0, closes: {} }))).toBe('passes');
  });

  it('stays closed when a scanner failed, whatever is fixed', () => {
    const failed = lane({ blocking: 0, scannerFailed: true });
    expect(statusOf(failed, new Set(['django', 'qs']))).toBe('stopped');
  });

  it('does not take inherited keys for fixes', () => {
    expect(remaining(lane(), new Set(['constructor', '__proto__'])).blocking).toBe(3);
  });

  it('says which lanes a plan opens', () => {
    const lanes = [lane(), lane({ id: 'b', blocking: 9, total: 9 })];
    const result = planResult(lanes, new Set(['django', 'qs']));
    expect(result.opened.map((l) => l.id)).toEqual(['a']);
    expect(result).toMatchObject({ wasStopped: true, isStopped: true, closed: 12 });
  });
});

it('maps the gate of a report', () => {
  expect(['failed', 'passed-with-issues', 'passed'].map(statusOfGate)).toEqual([
    'stopped',
    'warns',
    'passes',
  ]);
});

describe('shortTitle', () => {
  it('removes the package repeated by the scanner, and only that', () => {
    expect(shortTitle('nodejs-minimist: prototype pollution', 'minimist')).toBe(
      'Prototype pollution',
    );
    expect(shortTitle('python-Jinja2: sandbox escape', 'Jinja2')).toBe('Sandbox escape');
    expect(shortTitle('express: "qs" hangs', 'qs')).toBe('express: "qs" hangs');
    expect(shortTitle('qs: ', 'qs')).toBe('qs: ');
    expect(shortTitle('No prefix', 'qs')).toBe('No prefix');
    expect(shortTitle('S3: public', undefined)).toBe('S3: public');
  });
});

it('puts axis marks on round numbers', () => {
  expect(ticks(0)).toEqual([]);
  expect(ticks(2)).toEqual([1, 2]);
  expect(ticks(9)).toEqual([5]);
  expect(ticks(83)).toEqual([50]);
  expect(ticks(300)).toEqual([100, 200, 300]);
});
