import { describe, expect, it } from 'vitest';
import { baselineFingerprints, compareWithBaseline, evaluateGate } from '../src/index.js';
import { makeFinding } from './helpers.js';

const fp = (n: number): string => n.toString(16).padStart(32, '0');
const baseline = {
  buildId: 7,
  branch: 'main',
  generatedAt: '2026-12-20T00:00:00.000Z',
  fingerprints: new Set([fp(1), fp(2), fp(9)]),
};

describe('compareWithBaseline', () => {
  const findings = [
    makeFinding({ fingerprint: fp(1), severity: 'critical' }), // existing
    makeFinding({ fingerprint: fp(3), severity: 'high' }), // new, blocking
    makeFinding({ fingerprint: fp(4), severity: 'low' }), // new, not blocking
    makeFinding({
      fingerprint: fp(5),
      severity: 'critical',
      suppression: {
        type: 'false-positive',
        reason: 'x',
        approvedBy: ['a'],
        expires: '2027-01-01',
      },
    }), // new but suppressed
  ];

  it('marks new findings and counts fixed ones', () => {
    const { findings: marked, comparison } = compareWithBaseline(findings, baseline, 'high');
    expect(marked.map((f) => f.introduced)).toEqual([false, true, true, true]);
    expect(comparison).toEqual({
      baseline: { buildId: 7, branch: 'main', generatedAt: '2026-12-20T00:00:00.000Z' },
      new: 2,
      newBlocking: 1,
      fixed: 2,
    });
    expect(findings[0]?.introduced).toBeUndefined();
  });

  it('gate scope "new" blocks only introduced findings and fails safe without a comparison', () => {
    const { findings: marked } = compareWithBaseline(findings, baseline, 'high');
    expect(evaluateGate(marked, 'high', 'all').summary.blocking).toBe(2);
    expect(evaluateGate(marked, 'high', 'new')).toMatchObject({
      status: 'failed',
      summary: { blocking: 1 },
    });
    expect(evaluateGate(marked.slice(0, 1), 'high', 'new').status).toBe('passed-with-issues');
    // Not compared (introduced undefined): still blocks.
    expect(evaluateGate(findings.slice(0, 1), 'high', 'new').status).toBe('failed');
  });
});

describe('baselineFingerprints (untrusted report)', () => {
  it('keeps only well-formed fingerprints', () => {
    const set = baselineFingerprints({
      schemaVersion: 1,
      findings: [{ fingerprint: fp(1) }, { fingerprint: 'nope' }, null, { fingerprint: 3 }, {}],
    });
    expect([...(set ?? [])]).toEqual([fp(1)]);
  });

  it.each([null, 'x', { schemaVersion: 2, findings: [] }, { schemaVersion: 1 }])(
    'rejects %o',
    (input) => {
      expect(baselineFingerprints(input)).toBeUndefined();
    },
  );
});
