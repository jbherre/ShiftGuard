import { describe, expect, it } from 'vitest';
import type { RequestOptions } from '@shiftguard/api/types';
import { ApiError, type RequestDetail } from '../src/api.js';
import { matchEntry, readExport, toExport } from '../src/transfer.js';

const NOW = new Date('2026-12-01T10:00:00Z');
const FINGERPRINT = 'a'.repeat(32);
const detail = (patch: Partial<RequestDetail> = {}): RequestDetail => ({
  ...{ id: 'EXC-2026-0001', version: 2, phase: 'approved', type: 'false-positive' },
  ...{ expires: '2026-12-20', daysLeft: 19, requester: 'laura@example.com', mine: false },
  ...{ waitsForMe: false, renewals: 0, renews: undefined, actions: [], canResubmit: false },
  target: {
    ...{ repository: 'acme/Shop/web', pipeline: 'acme/Shop/1', fingerprint: FINGERPRINT },
    ...{ tool: 'trivy', ruleId: 'CVE-1', title: 'A problem', severity: 'low' },
  },
  draft: {
    type: 'false-positive',
    reason: 'It is never called.',
    evidence: 'The function is not in the bundle.',
    expires: '2026-12-20',
  },
  stages: [{ stage: 'security', by: 'marco@example.com', at: NOW.toISOString() }],
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
  ...{ finding: undefined, yaml: undefined, events: [] },
  ...patch,
});

function entry(patch: { expires?: string; repository?: string } = {}) {
  const [one] = toExport([detail()], NOW).exceptions;
  if (one === undefined) throw new Error('It was not exported');
  return {
    ...one,
    draft: { ...one.draft, ...(patch.expires && { expires: patch.expires }) },
    target: { ...one.target, ...(patch.repository && { repository: patch.repository }) },
  };
}

const options = (patch: Partial<RequestOptions> = {}): RequestOptions => ({
  target: { ...detail().target, pipeline: 'acme/Shop/9' },
  current: undefined,
  renews: undefined,
  renewals: 0,
  types: [{ type: 'false-positive', maxDays: 180, stages: ['security'] }],
  ...patch,
});
const REPOSITORIES = [{ id: 'Acme/shop/Web', pipelines: [{ pipeline: 'acme/Shop/9' }] }];

describe('export', () => {
  it('takes what is in force, with who approved it, and can be read back', () => {
    const missing = { stage: 'risk' as const, by: undefined, at: undefined };
    const all = [
      detail(),
      detail({ id: 'EXC-2026-0002', phase: 'expiring-soon', stages: [missing] }),
      detail({ id: 'EXC-2026-0003', phase: 'expired' }),
      detail({ id: 'EXC-2026-0004', phase: 'pending-risk' }),
      detail({ id: 'EXC-2026-0005', phase: 'revoked' }),
    ];
    const file = readExport(JSON.stringify(toExport(all, NOW)));
    expect(file).toMatchObject({ from: 'aws', exportedAt: NOW.toISOString() });
    expect(file?.exceptions.map((e) => [e.id, e.approvals.map((a) => a.by)])).toEqual([
      ['EXC-2026-0001', ['marco@example.com']],
      ['EXC-2026-0002', []],
    ]);
  });

  it('does not read anything else', () => {
    for (const text of ['', '{', '[]', '{"schemaVersion":1}']) {
      expect(readExport(text), text).toBeUndefined();
    }
  });
});

describe('import', () => {
  const match = (
    one = entry(),
    found: () => Promise<RequestOptions> = () => Promise.resolve(options()),
  ) => matchEntry(one, REPOSITORIES, found, NOW);

  it('finds the finding in the same repository, whatever its pipeline', async () => {
    const one = entry();
    expect(await match(one)).toEqual({ entry: one, pipeline: 'acme/Shop/9' });
  });

  it('says beforehand why one cannot be requested', async () => {
    const current = (phase: 'approved' | 'pending-risk') => () =>
      Promise.resolve(options({ current: { id: 'EXC-2026-0009', phase } }));
    const cases = [
      [await match(entry({ repository: 'acme/Shop/other' })), 'not-found'],
      [await match(entry({ expires: '2026-12-01' })), 'date-in-past'],
      [await match(entry({ expires: '2027-12-01' })), 'too-long'],
      [await match(entry(), current('approved')), 'already-approved'],
      [await match(entry(), current('pending-risk')), 'already-open'],
      [
        await match(entry(), () => Promise.resolve(options({ types: [] }))),
        'secret-not-acceptable',
      ],
      [await match(entry(), () => Promise.reject(new ApiError(404, 'not-found'))), 'not-found'],
      [
        await match(entry(), () => Promise.reject(new ApiError(409, 'finding-closed'))),
        'finding-closed',
      ],
    ] as const;
    for (const [candidate, problem] of cases) expect(candidate.problem).toBe(problem);
  });

  it('does not take a failure of the service for an answer', async () => {
    for (const error of [new ApiError(503), new TypeError('Failed to fetch')]) {
      await expect(match(entry(), () => Promise.reject(error))).rejects.toBe(error);
    }
  });
});
