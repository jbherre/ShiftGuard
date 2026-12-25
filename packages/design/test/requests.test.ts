import { describe, expect, it } from 'vitest';
import { commentSchema, maxDays } from '@shiftguard/core/requests';
import {
  EMPTY_DRAFT,
  checkComment,
  checkForm,
  dayFrom,
  fieldsOf,
  readForm,
  requestProblem,
  rowsOf,
  stepsOf,
  toForm,
  type DraftField,
  type DraftForm,
  type RequestChange,
  type RequestRow,
} from '../src/requests.js';

const now = new Date('2026-12-25T23:30:00Z');
const full: DraftForm = {
  type: 'risk-acceptance',
  reason: 'A reason that says enough.',
  evidence: 'Something that proves the scanner wrong.',
  impact: 'Someone could read the test logs.',
  controls: 'Only two people have access to them.',
  owner: 'Platform team',
  ticket: 'https://dev.azure.com/contoso/Store/_workitems/edit/7',
  expires: '2027-01-20',
};
const problems = (form: DraftForm, days = 90) => {
  const result = checkForm(form, days, now);
  return 'problems' in result ? result.problems : {};
};

describe('the form of a request', () => {
  it('sends only the fields of its type, without spaces around', () => {
    const result = checkForm({ ...full, type: 'false-positive', reason: '  Not used here. ' }, 365, now);
    expect(result).toEqual({
      draft: {
        type: 'false-positive',
        reason: 'Not used here.',
        evidence: full.evidence,
        expires: full.expires,
      },
    });
    expect(checkForm(full, 90, now)).toHaveProperty('draft.owner', 'Platform team');
    expect(checkForm(EMPTY_DRAFT, 90, now)).toEqual({ problems: {} });
  });

  it('says what is wrong with each field', () => {
    const empty = { ...EMPTY_DRAFT, type: 'risk-acceptance' } as const;
    expect(problems(empty)).toEqual(
      Object.fromEntries(fieldsOf('risk-acceptance').map((f) => [f, { code: 'empty' }])),
    );
    expect(problems({ ...full, reason: 'x'.repeat(1001) }).reason).toEqual({ code: 'long', n: 1000 });
    for (const ticket of ['AB#7', 'http://intranet/7', 'https://user:secret@example.com/7']) {
      expect(problems({ ...full, ticket }).ticket).toEqual({ code: 'url' });
    }
  });

  it.each([
    ['reason', 10],
    ['impact', 20],
    ['controls', 20],
    ['owner', 2],
  ] satisfies [DraftField, number][])('asks for the same length as core in %s', (field, least) => {
    expect(problems({ ...full, [field]: 'x'.repeat(least - 1) })[field]).toEqual({
      code: 'short',
      n: least,
    });
    expect(problems({ ...full, [field]: 'x'.repeat(least) })).toEqual({});
  });

  it('counts the days in UTC, as the API does', () => {
    expect(dayFrom(now, 0)).toBe('2026-12-25');
    expect(dayFrom(now, 7)).toBe('2027-01-01');
    const days = maxDays('risk-acceptance', 'critical');
    const at = (expires: string) => problems({ ...full, expires }, days).expires;
    expect(at(dayFrom(now, days))).toBeUndefined();
    expect(at(dayFrom(now, 1))).toBeUndefined();
    expect(at(dayFrom(now, days + 1))).toEqual({ code: 'date' });
    expect(at(dayFrom(now, 0))).toEqual({ code: 'date' });
    expect(at('soon')).toEqual({ code: 'date' });
  });

  it('starts from a request sent before, or from what was kept', () => {
    const result = checkForm({ ...full, type: 'false-positive' }, 365, now);
    if (!('draft' in result)) throw new Error('no draft');
    expect(toForm(result.draft)).toMatchObject({ type: 'false-positive', owner: '' });
    expect(readForm(JSON.parse(JSON.stringify(full)))).toEqual(full);
    expect(readForm({ type: 'ignore', reason: 7, owner: 'Ana', other: 'x' })).toEqual({
      ...EMPTY_DRAFT,
      owner: 'Ana',
    });
    expect(readForm(null)).toBeUndefined();
    expect(readForm('text')).toBeUndefined();
  });
});

describe('comments', () => {
  it('are required except to withdraw, with the length of core', () => {
    expect(checkComment('approve', ' ')).toEqual({ code: 'empty' });
    expect(checkComment('withdraw', ' ')).toBeUndefined();
    expect(checkComment('withdraw', 'short')).toEqual({ code: 'short', n: 10 });
    expect(checkComment('reject', 'x'.repeat(1001))).toEqual({ code: 'long', n: 1000 });
    expect(checkComment('reject', 'x'.repeat(10))).toBeUndefined();
    expect(commentSchema.safeParse('x'.repeat(9)).success).toBe(false);
  });
});

describe('approvals', () => {
  const stages = [
    { stage: 'security', by: 'marco@example.com', at: '2026-12-20T10:00:00Z' },
    { stage: 'risk' },
  ] as const;
  const statuses = (...args: Parameters<typeof stepsOf>) => stepsOf(...args).map((s) => s.status);

  it('say what is done, what is waited for and what never happened', () => {
    expect(statuses('pending-risk', stages)).toEqual(['done', 'now']);
    expect(statuses('pending-security', [{ stage: 'security' }, { stage: 'risk' }])).toEqual([
      'now',
      'next',
    ]);
    expect(statuses('withdrawn', stages)).toEqual(['done', 'none']);
    // The answer is a new text: nobody has approved it.
    expect(stepsOf('changes-requested', stages)).toEqual([
      { stage: 'security', status: 'again' },
      { stage: 'risk', status: 'again' },
    ]);
  });

  it('say who rejected', () => {
    const rejection: RequestChange = {
      requestId: 'EXC-2026-0001',
      seq: 3,
      at: '2026-12-21T10:00:00Z',
      by: 'ines@example.com',
      roles: ['RiskOwner'],
      action: 'reject',
      to: 'rejected',
    };
    expect(stepsOf('rejected', stages, [rejection])[1]).toEqual({
      stage: 'risk',
      by: 'ines@example.com',
      at: rejection.at,
      status: 'no',
    });
  });
});

describe('lists and errors', () => {
  it('separate what waits for a person and what they asked for', () => {
    const rows = [
      { id: '1', mine: true, waitsForMe: false },
      { id: '2', mine: false, waitsForMe: true },
    ] as unknown as RequestRow[];
    const ids = (view: 'waiting' | 'mine' | 'all') => rowsOf(rows, view).map((r) => r.id);
    expect([ids('waiting'), ids('mine'), ids('all')]).toEqual([['2'], ['1'], ['1', '2']]);
  });

  it('know the code of each rule, and nothing else', () => {
    expect(requestProblem('own-request')).toBe('own-request');
    expect(requestProblem('changed-meanwhile')).toBe('changed-meanwhile');
    expect(requestProblem('toString')).toBe('failed');
    expect(requestProblem(undefined)).toBe('failed');
  });
});
