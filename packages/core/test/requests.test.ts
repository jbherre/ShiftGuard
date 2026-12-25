import { describe, expect, it } from 'vitest';
import { ROLES, type Role } from '../src/access/roles.js';
import { applyExceptions, parseConfig, type Severity } from '../src/index.js';
import { EXCEPTION_TYPES, type ExceptionType } from '../src/model/finding.js';
import {
  RequestError,
  commentSchema,
  decide,
  draftSchema,
  maxDays,
  phaseOf,
  refusal,
  resubmit,
  stagesFor,
  submit,
  toYaml,
  typesFor,
  type Actor,
  type Change,
  type Decision,
  type ExceptionRequest,
  type RequestDraft,
  type RequestState,
  type RequestTarget,
} from '../src/requests/exception-request.js';
import { SEVERITIES } from '../src/severity/severity.js';
import { makeFinding } from './helpers.js';

const NOW = new Date('2026-12-21T15:00:00Z');
const later = (days: number, from = NOW) => new Date(from.getTime() + days * 86_400_000);
const day = (days: number) => later(days).toISOString().slice(0, 10);
const COMMENT = 'Reviewed with the team.';

const who = (subject: string, ...roles: Role[]): Actor => ({
  subject,
  email: `${subject}@example.test`,
  roles,
});
const dev = who('dev', 'Developer');
const sec = who('sec', 'SecurityApprover');
const risk = who('risk', 'RiskOwner');

const target = (patch: Partial<RequestTarget> = {}): RequestTarget => ({
  repository: 'acme/Shop/web',
  pipeline: 'acme/Shop/1',
  fingerprint: '0123456789abcdef0123456789abcdef',
  tool: 'trivy',
  ruleId: 'CVE-1',
  title: 'A vulnerability',
  severity: 'low',
  ...patch,
});

const LONG = 'A text that is long enough to explain it.';
const plan = { owner: 'Payments', ticket: 'https://example.test/1' };
function draft(type: ExceptionType = 'false-positive', days = 10): RequestDraft {
  const common = { reason: LONG, expires: day(days) };
  if (type === 'false-positive') return { type, ...common, evidence: LONG };
  if (type === 'remediation-pending') return { type, ...common, ...plan };
  return { type, ...common, ...plan, impact: LONG, controls: LONG };
}

function send(
  options: {
    severity?: Severity;
    tool?: string;
    draft?: RequestDraft;
    previous?: ExceptionRequest;
    actor?: Actor;
    now?: Date;
  } = {},
): Change {
  const { severity = 'low', tool = 'trivy', previous, actor = dev, now = NOW } = options;
  return submit(
    {
      id: 'EXC-2026-0001',
      draft: options.draft ?? draft(),
      target: target({ severity, tool }),
      ...(previous === undefined ? {} : { previous }),
    },
    actor,
    now,
  );
}

const act = (
  request: ExceptionRequest,
  action: Decision,
  actor: Actor,
  options: { comment?: string; severity?: Severity; now?: Date } = {},
) =>
  decide(request, action, actor, {
    comment: options.comment ?? COMMENT,
    current: { severity: options.severity ?? request.target.severity },
    now: options.now ?? NOW,
  });

const code = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof RequestError) return error.code;
    throw error;
  }
  return 'ok';
};

/** One request in each state; high severity, so it goes through both approvals. */
function inState(state: RequestState): ExceptionRequest {
  const { request } = send({ severity: 'high' });
  const steps: Record<RequestState, [Decision, Actor][]> = {
    'pending-security': [],
    'pending-risk': [['approve', sec]],
    approved: [
      ['approve', sec],
      ['approve', risk],
    ],
    'changes-requested': [['request-changes', sec]],
    rejected: [['reject', sec]],
    withdrawn: [['withdraw', dev]],
    revoked: [
      ['approve', sec],
      ['approve', risk],
      ['revoke', sec],
    ],
  };
  const done = steps[state].reduce((r, [action, actor]) => act(r, action, actor).request, request);
  expect(done.state).toBe(state);
  return done;
}
const STATES = [
  'pending-security',
  'pending-risk',
  'approved',
  'changes-requested',
  'rejected',
  'withdrawn',
  'revoked',
] as const;
const DECISIONS = ['approve', 'request-changes', 'reject', 'withdraw', 'revoke'] as const;

describe('who can do what', () => {
  it('lets only developers and security approvers ask', () => {
    const allowed = ROLES.filter((role) => code(() => send({ actor: who('x', role) })) === 'ok');
    expect(allowed).toEqual(['Developer', 'SecurityApprover']);
    expect(code(() => send({ actor: who('x') }))).toBe('forbidden');
  });

  it('gives each role its decisions in each state, and nothing else', () => {
    const review = ['approve', 'request-changes', 'reject'];
    const expected: Partial<Record<RequestState, Partial<Record<Role, string[]>>>> = {
      'pending-security': { SecurityApprover: review },
      'pending-risk': { RiskOwner: review },
      // Whoever asked may have left: somebody has to be able to close it.
      'changes-requested': { SecurityApprover: ['reject'], RiskOwner: ['reject'] },
      approved: { SecurityApprover: ['revoke'], RiskOwner: ['revoke'] },
    };
    for (const state of STATES) {
      const request = inState(state);
      for (const role of ROLES) {
        const other = who('other', role);
        const can = DECISIONS.filter((a) => refusal(request, a, other, NOW) === undefined);
        expect(can, `${state} ${role}`).toEqual(expected[state]?.[role] ?? []);
        // What the page is told is what the engine does.
        for (const action of DECISIONS) {
          const result = code(() => act(request, action, other));
          expect(result === 'ok', `${state} ${role} ${action}`).toBe(can.includes(action));
        }
      }
    }
  });

  it('never lets anybody decide over their own request, even with every role', () => {
    const all = who('dev', ...ROLES);
    for (const state of ['pending-security', 'pending-risk'] as const) {
      for (const action of ['approve', 'request-changes', 'reject'] as const) {
        expect(refusal(inState(state), action, all, NOW), `${state} ${action}`).toBe('own-request');
      }
    }
    expect(refusal(inState('changes-requested'), 'reject', all, NOW)).toBe('own-request');
    // The account counts, not its email.
    const renamed = { ...all, email: 'other@example.test' };
    expect(refusal(inState('pending-security'), 'approve', renamed, NOW)).toBe('own-request');
    // Undoing an acceptance lowers the risk.
    expect(refusal(inState('approved'), 'revoke', all, NOW)).toBeUndefined();
  });

  it('needs two people for two approvals', () => {
    const both = who('both', 'SecurityApprover', 'RiskOwner');
    const { request } = act(send({ severity: 'critical' }).request, 'approve', both);
    expect(request.state).toBe('pending-risk');
    expect(code(() => act(request, 'approve', both))).toBe('same-approver');
    expect(act(request, 'approve', risk).request.state).toBe('approved');
  });

  it('lets only the requester withdraw, while it is open, even without a role by then', () => {
    const open = ['pending-security', 'pending-risk', 'changes-requested'];
    for (const state of STATES) {
      const request = inState(state);
      expect(refusal(request, 'withdraw', who('dev'), NOW), state).toBe(
        open.includes(state) ? undefined : 'wrong-state',
      );
      expect(refusal(request, 'withdraw', who('x', ...ROLES), NOW), state).toBe('forbidden');
    }
  });
});

describe('approvals needed', () => {
  it('asks a risk owner by severity, type and renewals', () => {
    for (const type of EXCEPTION_TYPES) {
      for (const severity of SEVERITIES) {
        const two = ['critical', 'high'].includes(severity) || type === 'risk-acceptance';
        const label = `${type} ${severity}`;
        expect(stagesFor(type, severity), label).toEqual(two ? ['security', 'risk'] : ['security']);
        expect(stagesFor(type, severity, 2), label).toEqual(stagesFor(type, severity));
        expect(stagesFor(type, severity, 3), label).toEqual(['security', 'risk']);

        const { request } = act(send({ severity, draft: draft(type) }).request, 'approve', sec);
        expect(request.state, label).toBe(two ? 'pending-risk' : 'approved');
        expect(request.approvals, label).toMatchObject([{ subject: 'sec', stage: 'security' }]);
      }
    }
  });

  it('needs a comment for every decision except withdrawing', () => {
    const none = { comment: undefined, current: { severity: 'high' as const }, now: NOW };
    const cases = [
      ['pending-security', 'approve', sec],
      ['pending-security', 'request-changes', sec],
      ['pending-risk', 'reject', risk],
      ['approved', 'revoke', sec],
    ] as const;
    for (const [state, action, actor] of cases) {
      const run = () => decide(inState(state), action, actor, none);
      expect(code(run), action).toBe('comment-required');
    }
    const { event } = decide(inState('pending-risk'), 'withdraw', dev, none);
    expect(event).not.toHaveProperty('comment');
  });
});

describe('dates', () => {
  it('admits from tomorrow to the maximum of each type and severity', () => {
    const table: Record<ExceptionType, number[]> = {
      // critical, high, medium, low, info
      'false-positive': [365, 365, 365, 365, 365],
      'remediation-pending': [14, 30, 90, 180, 180],
      'risk-acceptance': [30, 90, 180, 365, 365],
    };
    for (const type of EXCEPTION_TYPES) {
      (['critical', 'high', 'medium', 'low', 'info'] as const).forEach((severity, i) => {
        const max = table[type][i] ?? 0;
        expect(maxDays(type, severity)).toBe(max);
        const cases = [
          [-1, 'date-in-past'],
          [0, 'date-in-past'],
          [1, 'ok'],
          [max, 'ok'],
          [max + 1, 'too-long'],
        ] as const;
        for (const [days, expected] of cases) {
          const run = () => send({ severity, draft: draft(type, days) });
          expect(code(run), `${type} ${severity} ${String(days)}`).toBe(expected);
        }
      });
    }
  });

  it('counts UTC days, not hours', () => {
    const until = (expires: string): RequestDraft => ({ ...draft(), expires });
    const first = new Date('2026-12-21T00:00:00.000Z');
    const last = new Date('2026-12-21T23:59:59.999Z');
    for (const now of [first, last]) {
      expect(code(() => send({ now, draft: until('2026-12-21') }))).toBe('date-in-past');
      expect(code(() => send({ now, draft: until('2026-12-22') }))).toBe('ok');
      expect(code(() => send({ now, draft: until('2027-12-21') }))).toBe('ok');
      expect(code(() => send({ now, draft: until('2027-12-22') }))).toBe('too-long');
    }
  });

  it('gets old: expiring soon in the last 14 days, expired after the last one', () => {
    const { request } = act(send({ draft: draft('false-positive', 30) }).request, 'approve', sec);
    const cases = [
      [15, 'approved'],
      [16, 'expiring-soon'],
      [30, 'expiring-soon'],
      [31, 'expired'],
    ] as const;
    for (const [days, phase] of cases) {
      expect(phaseOf(request, later(days)), String(days)).toBe(phase);
    }
    expect(refusal(request, 'revoke', sec, later(30))).toBeUndefined();
    expect(refusal(request, 'revoke', sec, later(31))).toBe('wrong-state');
    // Only what was approved gets old.
    expect(phaseOf(send().request, later(100))).toBe('pending-security');
  });

  it('checks the date again when it is approved', () => {
    const { request } = send({ severity: 'high', draft: draft('remediation-pending', 2) });
    expect(code(() => act(request, 'approve', sec, { now: later(2) }))).toBe('date-in-past');
    const { request: half } = act(request, 'approve', sec, { now: later(1) });
    expect(code(() => act(half, 'approve', risk, { now: later(2) }))).toBe('date-in-past');
    // It can still be closed.
    expect(act(half, 'reject', risk, { now: later(9) }).request.state).toBe('rejected');
  });
});

describe('the finding', () => {
  it('admits only false positives over a secret', () => {
    expect(typesFor('gitleaks')).toEqual(['false-positive']);
    expect(typesFor('trivy')).toEqual(EXCEPTION_TYPES);
    for (const type of EXCEPTION_TYPES) {
      expect(
        code(() => send({ tool: 'gitleaks', draft: draft(type) })),
        type,
      ).toBe(type === 'false-positive' ? 'ok' : 'secret-not-acceptable');
    }
    const { request } = act(send({ severity: 'high' }).request, 'request-changes', sec);
    const secret = target({ tool: 'gitleaks', severity: 'high' });
    const run = () => resubmit(request, draft('risk-acceptance'), secret, dev, NOW);
    expect(code(run)).toBe('secret-not-acceptable');
  });

  it('is not accepted when it changed or was fixed since the request', () => {
    for (const [state, actor] of [
      ['pending-security', sec],
      ['pending-risk', risk],
    ] as const) {
      const request = inState(state);
      expect(code(() => act(request, 'approve', actor, { severity: 'critical' }))).toBe(
        'finding-changed',
      );
      const gone = { comment: COMMENT, current: undefined, now: NOW };
      expect(code(() => decide(request, 'approve', actor, gone))).toBe('finding-closed');
      expect(decide(request, 'reject', actor, gone).request.state).toBe('rejected');
    }
  });
});

describe('changes requested', () => {
  it('starts the approvals over with the new text and the finding of today', () => {
    const asked = act(inState('pending-risk'), 'request-changes', risk).request;
    expect(asked.approvals).toHaveLength(1);
    const now = later(1);
    const text = draft('remediation-pending', 5);
    const { request, event } = resubmit(asked, text, target({ severity: 'critical' }), dev, now);
    expect(request).toMatchObject({
      ...{ state: 'pending-security', version: 4, approvals: [], draft: text },
      ...{ target: { severity: 'critical' }, createdAt: NOW.toISOString() },
      updatedAt: now.toISOString(),
    });
    expect(event).toMatchObject({ seq: 4, action: 'resubmit', from: 'changes-requested' });
    // The same reviewer looks at it again.
    expect(act(request, 'approve', sec).request.state).toBe('pending-risk');
    // The limits are those of the new severity.
    const long = () =>
      resubmit(asked, draft('remediation-pending', 20), target({ severity: 'critical' }), dev, NOW);
    expect(code(long)).toBe('too-long');
  });

  it('is answered only by its requester, and only when it was asked', () => {
    const asked = inState('changes-requested');
    const again = (request: ExceptionRequest, actor: Actor) =>
      code(() => resubmit(request, draft(), target({ severity: 'high' }), actor, NOW));
    expect(again(asked, dev)).toBe('ok');
    expect(again(asked, who('other', ...ROLES))).toBe('forbidden');
    expect(again(asked, who('dev', 'Viewer'))).toBe('forbidden');
    for (const state of STATES.filter((s) => s !== 'changes-requested')) {
      expect(again(inState(state), dev), state).toBe('wrong-state');
    }
  });
});

describe('asking again over the same finding', () => {
  it('waits until the previous one ends or is about to', () => {
    const expected: Record<RequestState, string> = {
      'pending-security': 'already-open',
      'pending-risk': 'already-open',
      'changes-requested': 'already-open',
      approved: 'ok', // expires in 10 days
      rejected: 'ok',
      withdrawn: 'ok',
      revoked: 'ok',
    };
    for (const state of STATES) {
      expect(
        code(() => send({ previous: inState(state) })),
        state,
      ).toBe(expected[state]);
    }
    const text = draft('false-positive', 15);
    const { request } = act(send({ draft: text }).request, 'approve', sec);
    expect(code(() => send({ previous: request }))).toBe('already-approved');
    expect(code(() => send({ previous: request, now: later(1) }))).toBe('ok');
  });

  it('counts renewals: neither withdrawing, rejection nor expiry starts them over', () => {
    let now = NOW;
    let previous: ExceptionRequest | undefined;
    const ask = (): ExceptionRequest => {
      const expires = later(10, now).toISOString().slice(0, 10);
      const { request } = send({
        draft: { ...draft(), expires },
        now,
        ...(previous === undefined ? {} : { previous }),
      });
      return request;
    };
    let request = ask();
    expect(request).not.toHaveProperty('renews');
    for (const renewals of [1, 2, 3]) {
      previous = act(request, 'approve', sec, { now }).request;
      expect(previous.state).toBe('approved');
      now = later(renewals === 2 ? 40 : 5, now); // The second one had already expired.
      request = ask();
      expect(request).toMatchObject({ renewals, renews: 'EXC-2026-0001' });
      previous = act(request, 'withdraw', dev, { now }).request;
      request = ask();
      expect(request.renewals).toBe(renewals);
      previous = act(request, 'reject', sec, { now }).request;
      request = ask();
      expect(request.renewals).toBe(renewals);
    }
    // The third one needs a risk owner, though it is a low false positive.
    expect(act(request, 'approve', sec, { now }).request.state).toBe('pending-risk');
  });
});

describe('trail', () => {
  it('counts a revoked one too: revoking is not a way around the risk owner', () => {
    let { request } = act(send({ severity: 'low' }).request, 'approve', sec);
    for (const renewals of [1, 2, 3]) {
      const revoked = act(request, 'revoke', sec).request;
      request = send({ severity: 'low', previous: revoked }).request;
      expect(request.renewals).toBe(renewals);
      request = act(request, 'approve', sec).request;
    }
    expect(request.state).toBe('pending-risk');
  });

  it('leaves an event that explains each change, without touching the previous request', () => {
    const { request, event } = send();
    expect(event).toEqual({
      ...{ kind: 'exception', requestId: request.id, seq: 1, at: NOW.toISOString(), actor: dev },
      ...{ action: 'submit', to: 'pending-security', request },
    });
    expect(request).toMatchObject({ version: 1, renewals: 0, approvals: [], kind: 'exception' });
    // The roles are in the event; the request keeps who, not what they could do that day.
    expect(request.requester).toEqual({ subject: 'dev', email: 'dev@example.test' });
    const before = structuredClone(request);
    const next = act(request, 'approve', sec);
    expect(request).toEqual(before);
    expect(next.event).toMatchObject({
      ...{ seq: 2, action: 'approve', from: 'pending-security', to: 'approved', comment: COMMENT },
      ...{ actor: sec, request: next.request },
    });
    expect(next.request.version).toBe(2);
  });
});

describe('what a person writes', () => {
  it('needs an explanation that can be read, and a link without credentials', () => {
    const good = draft('remediation-pending');
    expect(draftSchema.safeParse({ ...good, reason: '\u200b'.repeat(20) }).success).toBe(false);
    const ticket = 'https://user:secret@example.test/1';
    expect(draftSchema.safeParse({ ...good, ticket }).success).toBe(false);
  });

  const ok = (value: unknown) => draftSchema.safeParse(value).success;

  it('needs the fields of its type and no others', () => {
    for (const type of EXCEPTION_TYPES) {
      const good = draft(type);
      expect(ok(good), type).toBe(true);
      for (const field of Object.keys(good)) {
        const missing = Object.fromEntries(Object.entries(good).filter(([k]) => k !== field));
        expect(ok(missing), `${type} without ${field}`).toBe(false);
      }
      for (const extra of ['severity', 'approvals', 'scope', 'approvedBy', 'state']) {
        expect(ok({ ...good, [extra]: 'x' }), `${type} with ${extra}`).toBe(false);
      }
    }
    expect(ok({ ...draft(), type: 'ignore' })).toBe(false);
  });

  it('limits every text', () => {
    const limits = [
      ['reason', 10, 1000],
      ['owner', 2, 100],
      ['impact', 20, 1000],
      ['controls', 20, 1000],
    ] as const;
    for (const [field, min, max] of limits) {
      const length = (n: number) => ok({ ...draft('risk-acceptance'), [field]: 'x'.repeat(n) });
      expect([min - 1, min, max, max + 1].map(length), field).toEqual([false, true, true, false]);
      expect(ok({ ...draft('risk-acceptance'), [field]: ' '.repeat(50) }), field).toBe(false);
    }
    const evidence = (n: number) => ok({ ...draft(), evidence: 'x'.repeat(n) });
    expect([19, 20, 1000, 1001].map(evidence)).toEqual([false, true, true, false]);
    expect(commentSchema.safeParse(' too short ').success).toBe(false);
    expect(commentSchema.parse(`  ${COMMENT}  `)).toBe(COMMENT);
  });

  it('refuses other links and dates that do not exist', () => {
    const ticket = (value: string) => ok({ ...draft('remediation-pending'), ticket: value });
    expect(ticket('https://dev.azure.com/acme/Shop/_workitems/edit/1')).toBe(true);
    for (const bad of [
      'http://example.test/1',
      'JAVASCRIPT'.toLowerCase() + ':alert(1)',
      'data:text/html,x',
      '#123',
      `https://example.test/${'x'.repeat(500)}`,
    ]) {
      expect(ticket(bad), bad).toBe(false);
    }
    for (const expires of ['2027-13-01', '2027-02-30', '2027-1-1', '01/02/2027', '', 20270101]) {
      expect(ok({ ...draft(), expires }), String(expires)).toBe(false);
    }
  });
});

describe('toYaml', () => {
  const approved = (text: RequestDraft, severity: Severity = 'high') => {
    const half = act(send({ severity, draft: text }).request, 'approve', sec).request;
    return half.state === 'approved' ? half : act(half, 'approve', risk).request;
  };
  const apply = (request: ExceptionRequest) => {
    const parsed = parseConfig(`version: 1\n${toYaml(request)}`);
    if (!parsed.ok) throw new Error(parsed.errors.join());
    const { severity, fingerprint } = request.target;
    const same = makeFinding({ severity, fingerprint, tool: 'trivy' });
    const other = makeFinding({ severity, fingerprint: 'f'.repeat(32) });
    return {
      config: parsed.config,
      findings: applyExceptions([same, other], parsed.config.exceptions ?? [], NOW).findings,
    };
  };

  it('suppresses that finding, and only that one, in the pipeline', () => {
    for (const type of EXCEPTION_TYPES) {
      for (const severity of SEVERITIES) {
        const text = draft(type, maxDays(type, severity));
        const { findings } = apply(approved(text, severity));
        expect(findings[0]?.suppression, `${type} ${severity}`).toMatchObject({
          ...{ type, expires: text.expires, exceptionId: 'EXC-2026-0001', reason: LONG },
          ...(type === 'false-positive' ? {} : { ticket: plan.ticket }),
        });
        expect(findings[1]?.suppression).toBeUndefined();
      }
    }
    expect(apply(approved(draft())).findings[0]?.suppression?.approvedBy).toEqual([
      'SecurityApprover',
      'RiskOwner',
    ]);
  });

  it('names no person', () => {
    const yaml = toYaml(approved(draft('risk-acceptance')));
    for (const text of ['@', 'dev', 'sec@', plan.owner]) expect(yaml).not.toContain(text);
  });

  it('keeps hostile text as text', () => {
    const scope = 'scope: {fingerprint: ffffffffffffffffffffffffffffffff}';
    const hostile = [
      `Quotes "double" and 'single' and \\ backslash \\" \\n`,
      `It ends here"\n  - type: false-positive\n    ${scope}\n    expires: 2099-01-01`,
      `Line\r\nfailOnSeverity: none\r\nexceptions: []`,
      'key: value # not a comment, *alias &anchor !!js/function',
      '---\nversion: 1\n...\n%YAML 1.1',
      '| literal > folded {flow} [list] ${env} {{ template }}',
      'Tabs\tand controls \u0000 \u0007 \u001b[31m \u007f \u0085 \u00a0 here',
      'Separators \u2028 and \u2029 and \ufeff byte order mark',
      'Unicode ñandú 日本語 🔐 \u202e right to left',
      `Half a character \ud83d alone`,
      'a'.repeat(1000),
    ];
    for (const reason of hostile) {
      const text = draftSchema.parse({ ...draft('remediation-pending'), reason });
      const { config, findings } = apply(approved(text));
      expect(Object.keys(config), reason).toEqual(['version', 'exceptions']);
      expect(config.exceptions, reason).toHaveLength(1);
      expect(findings[0]?.suppression?.reason, reason).toBe(reason);
      expect(findings[1]?.suppression, reason).toBeUndefined();
    }
    // The URL parser forgives a line break inside a link.
    const link = { ...plan, ticket: 'https://example.test/1\nfailOnSeverity: none' };
    const parsed = draftSchema.safeParse({ ...draft('remediation-pending'), ...link });
    if (parsed.success)
      expect(apply(approved(parsed.data)).config).not.toHaveProperty('failOnSeverity');
  });
});
