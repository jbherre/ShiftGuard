import { describe, expect, it } from 'vitest';
import { acceptedRisk, businessDays } from '../src/requests/metrics.js';
import type { ExceptionRequest } from '../src/requests/exception-request.js';

const NOW = new Date('2026-12-28T12:00:00Z');
const who = { subject: 's', email: 's@example.test' };
let last = 0;

/** Approved on `on`, or still waiting without it. */
function request(
  on: string | undefined,
  patch: Partial<ExceptionRequest> = {},
  target: Partial<ExceptionRequest['target']> = {},
  type: 'false-positive' | 'remediation-pending' = 'false-positive',
): ExceptionRequest {
  last += 1;
  return {
    ...{ id: `EXC-${String(last)}`, kind: 'exception', version: 2, requester: who, renewals: 0 },
    state: on === undefined ? 'pending-security' : 'approved',
    target: {
      ...{ repository: 'a/b/web', pipeline: 'p', fingerprint: String(last), tool: 'trivy' },
      ...{ ruleId: 'CVE-1', title: 'A problem', severity: 'high', ...target },
    },
    draft: {
      ...{ reason: '', expires: '2027-03-01' },
      ...(type === 'false-positive'
        ? { type, evidence: '' }
        : { type, owner: '', ticket: 'https://example.test' }),
    },
    approvals: on === undefined ? [] : [{ ...who, stage: 'security', at: on }],
    createdAt: on ?? '2026-12-20T00:00:00Z',
    updatedAt: on ?? '2026-12-20T00:00:00Z',
    ...patch,
  };
}
const expiring = (r: ExceptionRequest, expires: string): ExceptionRequest => ({
  ...r,
  draft: { ...r.draft, expires },
});

describe('acceptedRisk', () => {
  it('has nothing to say without requests', () => {
    const risk = acceptedRisk([], NOW);
    expect(risk).toMatchObject({ debt: 0, renewed: 0, decided: 0, repositories: [] });
    expect(risk).not.toHaveProperty('ageP90Days');
    expect(risk).not.toHaveProperty('decisionDays');
    expect(risk.trend).toHaveLength(13);
    expect(risk.trend.at(-1)?.day).toBe('2026-12-28');
  });

  it('adds up only what applies now, and its last day counts', () => {
    const on = '2026-12-01T00:00:00Z';
    const risk = acceptedRisk(
      [
        request(on, {}, { severity: 'critical' }),
        request(on, {}, { severity: 'low', repository: 'a/b/api' }, 'remediation-pending'),
        expiring(request(on), '2026-12-28'),
        expiring(request(on), '2026-12-27'),
        request(on, { state: 'revoked', updatedAt: '2026-12-10T00:00:00Z' }),
        request(on, { state: 'pending-risk' }),
        request(undefined),
      ],
      NOW,
    );
    expect(risk.debt).toBe(15.5);
    expect(risk.active).toEqual({ critical: 1, high: 1, medium: 0, low: 1, info: 0 });
    expect(risk.byType).toEqual({
      'false-positive': 2,
      'remediation-pending': 1,
      'risk-acceptance': 0,
    });
    expect(risk.repositories).toEqual([
      { repository: 'a/b/web', count: 2, debt: 15 },
      { repository: 'a/b/api', count: 1, debt: 0.5 },
    ]);
  });

  it('knows the past: what expired or was revoked since then', () => {
    const { trend } = acceptedRisk(
      [
        expiring(request('2026-11-01T00:00:00Z'), '2026-12-20'),
        request('2026-11-20T00:00:00Z', { state: 'revoked', updatedAt: '2026-12-10T00:00:00Z' }),
      ],
      NOW,
    );
    expect(trend.map((p) => p.counts.high)).toEqual([0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 1, 0, 0]);
  });

  it('counts a renewed finding once, and as old as the first time', () => {
    const first = request('2026-10-29T12:00:00Z', {}, { fingerprint: 'same' });
    const renewal = request(
      '2026-12-26T12:00:00Z',
      { renews: first.id, renewals: 1 },
      { fingerprint: 'same' },
    );
    const risk = acceptedRisk([renewal, first], NOW);
    expect(risk).toMatchObject({ debt: 5, renewed: 1, ageP90Days: 60 });
  });

  it('measures the decisions of the last 90 days in business days', () => {
    // Friday noon to Monday noon.
    const createdAt = '2026-12-18T12:00:00Z';
    const at = '2026-12-21T12:00:00Z';
    const risk = acceptedRisk(
      [
        request(at, { createdAt }),
        request(undefined, { state: 'rejected', createdAt: at, updatedAt: '2026-12-24T12:00:00Z' }),
        request('2026-12-24T12:00:00Z', { createdAt: '2026-12-17T12:00:00Z' }),
        request('2026-09-01T00:00:00Z', { createdAt: '2026-06-01T00:00:00Z' }),
        request(undefined, { state: 'withdrawn' }),
      ],
      NOW,
    );
    expect(risk).toMatchObject({ decided: 3, decisionDays: 3 });
  });

  it('names the rules with the most false positives', () => {
    const on = '2026-12-01T00:00:00Z';
    const { falsePositives } = acceptedRisk(
      [
        request(on, {}, { ruleId: 'CVE-9' }),
        request(on),
        request(on),
        request(on, {}, { ruleId: 'CVE-5' }, 'remediation-pending'),
      ],
      NOW,
    );
    expect(falsePositives.map((r) => [r.ruleId, r.count])).toEqual([
      ['CVE-1', 2],
      ['CVE-9', 1],
    ]);
  });
});

it('business days skip the weekend', () => {
  const at = (iso: string) => Date.parse(iso);
  expect(businessDays(at('2026-12-18T12:00:00Z'), at('2026-12-21T12:00:00Z'))).toBe(1);
  expect(businessDays(at('2026-12-19T00:00:00Z'), at('2026-12-20T23:00:00Z'))).toBe(0);
  expect(businessDays(at('2026-12-21T00:00:00Z'), at('2026-12-21T00:00:00Z'))).toBe(0);
});
