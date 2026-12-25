import { describe, expect, it } from 'vitest';
import { ROLES, can, type Role } from '@shiftguard/core/roles';
import type { RequestDraft } from '@shiftguard/core/requests';
import { handleRequest, type AppDeps } from '../src/app.js';
import { newSession, type Session } from '../src/auth/session.js';
import { portalConfigSchema } from '../src/config.js';
import type { Request } from '../src/http.js';
import type { FindingRow, PipelineRow } from '../src/queries.js';
import { REQUEST_ROUTES } from '../src/request-routes.js';
import {
  memoryRequests,
  type AuditList,
  type RequestDetail,
  type RequestList,
  type RequestOptions,
} from '../src/requests.js';
import { sampleData, sampleRequests, sampleStore } from '../src/sample.js';

const ORIGIN = 'https://portal.example.test';
const START = Date.parse('2026-12-21T12:00:00Z');
const DAY = 86_400_000;
const LONG = 'A text that is long enough to explain it.';
const COMMENT = 'Reviewed with the team.';
const print = (n: number) => String(n).padStart(32, '0');
const day = (days: number, from = START) => new Date(from + days * DAY).toISOString().slice(0, 10);
const falsePositive = (patch: Partial<RequestDraft> = {}) => ({
  ...{ type: 'false-positive', reason: LONG, evidence: LONG, expires: day(10) },
  ...patch,
});

const PEOPLE = {
  dev: ['Developer'],
  dev2: ['Developer'],
  sec: ['SecurityApprover'],
  sec2: ['SecurityApprover'],
  risk: ['RiskOwner'],
  admin: ['Admin'],
  viewer: ['Viewer'],
  nobody: [],
  all: [...ROLES],
} satisfies Record<string, Role[]>;
type Person = keyof typeof PEOPLE;
const subjectOf = (name: string) => `subject-of-${name}`;

/** Pipelines 1 and 2 scan the repository web; 3 scans another one. */
const pipeline = (id: number): PipelineRow => ({
  ...{ pipeline: `acme/Shop/${String(id)}`, buildId: 5, gate: 'failed', threshold: 'high' },
  ...{ blocking: 1, tools: ['trivy'], active: 1, suppressed: 0 },
  bySeverity: { critical: 0, high: 0, medium: 0, low: 1, info: 0 },
  generatedAt: '2026-12-20T00:00:00Z',
  updatedAt: '2026-12-20T00:00:00Z',
  source: { repository: id === 3 ? 'other' : 'web' },
});
const finding = (p: number, n: number, patch: Partial<FindingRow> = {}): FindingRow => ({
  ...{ pipeline: `acme/Shop/${String(p)}`, fingerprint: print(n), status: 'active' },
  ...{ severity: 'low', tool: 'trivy', ruleId: `CVE-${String(n)}`, title: 'A problem' },
  firstSeen: '2026-12-01T00:00:00Z',
  lastSeen: '2026-12-20T00:00:00Z',
  ...patch,
});

function setup() {
  const clock = { now: START };
  const sessions = new Map<string, Session>();
  const findings = [
    finding(1, 1),
    finding(1, 2, { severity: 'critical', file: 'src/Login.ts' }),
    finding(1, 3, { status: 'fixed' }),
    finding(1, 4, { severity: 'high', tool: 'gitleaks' }),
  ];
  const logs: string[] = [];
  const requests = memoryRequests();
  const deps: AppDeps = {
    config: portalConfigSchema.parse({
      ...{ origin: ORIGIN, issuer: 'https://issuer.example.test/pool', clientId: 'client-1' },
      loginUrl: 'https://login.example.test',
    }),
    store: {
      ...requests,
      getSession: (id) => Promise.resolve(sessions.get(id)),
      putSession: () => Promise.resolve(),
      touchSession: () => Promise.resolve(),
      setDataSource: () => Promise.resolve(),
      deleteSession: () => Promise.resolve(),
      listPipelines: () => Promise.resolve([1, 2, 3].map(pipeline)),
      listScans: () => Promise.resolve([]),
      listFindings: () => Promise.resolve([]),
      getFinding: (p, f) =>
        Promise.resolve(findings.find((x) => x.pipeline === p && x.fingerprint === f)),
    },
    login: () => Promise.reject(new Error('not used')),
    now: () => new Date(clock.now),
    log: (message, fields) => logs.push(JSON.stringify({ message, ...fields })),
  };

  const call = async (
    name: Person,
    method: string,
    target: string,
    body?: unknown,
    options: { headers?: Record<string, string | undefined>; sample?: boolean } = {},
  ) => {
    const identity = {
      ...{ subject: subjectOf(name), email: `${name}@example.test` },
      roles: PEOPLE[name],
    };
    const { token, session } = newSession(identity, clock.now / 1000);
    sessions.set(
      session.id,
      options.sample === true ? { ...session, dataSource: 'sample' } : session,
    );
    const url = new URL(target, ORIGIN);
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    const request: Request = {
      ...{ method, path: url.pathname, query: url.searchParams },
      headers: {
        ...{ origin: ORIGIN, 'x-csrf-token': session.csrf, 'content-type': 'application/json' },
        ...options.headers,
      },
      cookies: new Map([['__Host-sg_session', token]]),
      ...(body === undefined ? {} : { body: text }),
    };
    const response = await handleRequest(deps, request);
    expect(response.body, target).not.toContain('subject');
    return { status: response.status, body: JSON.parse(response.body ?? 'null') as unknown };
  };

  const create = (name: Person, n = 1, draft: object = falsePositive(), p = 1) =>
    call(name, 'POST', '/api/requests', {
      ...{ pipeline: `acme/Shop/${String(p)}`, fingerprint: print(n), draft },
    });
  const decision = (name: Person, id: string, version: number, action: string) =>
    call(name, 'POST', '/api/request/decision', { id, version, action, comment: COMMENT });
  const detail = async (name: Person, id: string) =>
    (await call(name, 'GET', `/api/request?id=${id}`)).body as RequestDetail;
  const list = async (name: Person) =>
    ((await call(name, 'GET', '/api/requests')).body as RequestList).items;
  return { deps, clock, findings, logs, call, create, decision, detail, list };
}

const ONE = 'EXC-2026-0001';
const refused = (status: number, error: string) => ({ status, body: { error } });
const saved = (version: number, state: string, id = ONE) => ({
  status: 200,
  body: { id, version, state },
});

describe('access', () => {
  it('denies every route to an account without roles, and gives each one its permission', async () => {
    const t = setup();
    for (const [route, { permission }] of Object.entries(REQUEST_ROUTES)) {
      const [method = '', path = ''] = route.split(' ');
      const body = method === 'POST' ? {} : undefined;
      for (const name of ['nobody', 'viewer', 'dev', 'sec', 'risk', 'admin'] as const) {
        const { status } = await t.call(name, method, path, body);
        expect(status === 403, `${name} ${route}`).toBe(!can(PEOPLE[name], permission));
      }
    }
  });

  it('lets an administrator look, and neither ask nor decide', async () => {
    const t = setup();
    await t.create('dev');
    expect((await t.create('admin', 2)).status).toBe(403);
    for (const action of ['approve', 'reject', 'request-changes', 'withdraw', 'revoke']) {
      expect(await t.decision('admin', ONE, 1, action), action).toEqual(refused(403, 'forbidden'));
    }
    expect((await t.detail('admin', ONE)).actions).toEqual([]);
  });

  it('shows the trail to who reviews it, newest first and up to its limit', async () => {
    const t = setup();
    await t.create('dev');
    t.clock.now += 1000;
    await t.decision('sec', ONE, 1, 'approve');
    for (const name of ['sec', 'risk', 'admin'] as const) {
      const { items, limit } = (await t.call(name, 'GET', '/api/audit')).body as AuditList;
      expect(limit).toBe(200);
      expect(items).toMatchObject([
        { action: 'approve', by: 'sec@example.test', roles: ['SecurityApprover'], seq: 2 },
        { action: 'submit', by: 'dev@example.test', seq: 1 },
      ]);
    }
    for (const name of ['viewer', 'dev'] as const) {
      expect((await t.call(name, 'GET', '/api/audit')).status, name).toBe(403);
    }
    for (let version = 2; version < 252; version += 2) {
      t.clock.now += DAY;
      const made = await t.create('dev', 1, falsePositive({ expires: day(9, t.clock.now) }));
      const { id } = made.body as { id: string };
      await t.decision('dev', id, 1, 'withdraw');
    }
    const { items } = (await t.call('admin', 'GET', '/api/audit')).body as AuditList;
    expect(items).toHaveLength(200);
  });
});

describe('life of a request', () => {
  it('goes from the developer to the pipeline through two approvals', async () => {
    const t = setup();
    expect(await t.create('dev', 2)).toEqual(saved(1, 'pending-security'));
    expect(await t.list('sec')).toMatchObject([
      {
        ...{ id: ONE, mine: false, waitsForMe: true, phase: 'pending-security', daysLeft: 10 },
        ...{ requester: 'dev@example.test', stages: [{ stage: 'security' }, { stage: 'risk' }] },
        target: { repository: 'acme/Shop/web', severity: 'critical', file: 'src/Login.ts' },
      },
    ]);
    expect(await t.list('dev')).toMatchObject([{ mine: true, waitsForMe: false }]);
    expect((await t.detail('risk', ONE)).actions).toEqual([]);

    expect(await t.decision('sec', ONE, 1, 'approve')).toEqual(saved(2, 'pending-risk'));
    expect((await t.detail('risk', ONE)).yaml).toBeUndefined();
    expect(await t.decision('sec2', ONE, 2, 'approve')).toEqual(refused(403, 'forbidden'));
    expect(await t.decision('risk', ONE, 2, 'approve')).toEqual(saved(3, 'approved'));

    const end = await t.detail('viewer', ONE);
    expect(end).toMatchObject({
      ...{ phase: 'expiring-soon', finding: { status: 'active', severity: 'critical' } },
      stages: [{ by: 'sec@example.test' }, { by: 'risk@example.test' }],
      events: [
        { action: 'submit', to: 'pending-security' },
        { action: 'approve', comment: COMMENT },
        { action: 'approve', from: 'pending-risk', to: 'approved' },
      ],
    });
    expect(end.yaml).toContain(`id: ${ONE}`);
    expect(await t.decision('risk', ONE, 3, 'revoke')).toEqual(saved(4, 'revoked'));
    expect((await t.detail('dev', ONE)).yaml).toBeUndefined();
  });

  it('refuses the own request and a second approval by the same person', async () => {
    const t = setup();
    await t.create('all', 2);
    expect(await t.decision('all', ONE, 1, 'approve')).toEqual(refused(403, 'own-request'));
    expect((await t.detail('all', ONE)).actions).toEqual(['withdraw']);

    const u = setup();
    await u.create('dev', 2);
    await u.decision('all', ONE, 1, 'approve');
    expect(await u.decision('all', ONE, 2, 'approve')).toEqual(refused(403, 'same-approver'));
  });

  it('comes back with changes only from its requester', async () => {
    const t = setup();
    await t.create('dev', 2);
    await t.decision('sec', ONE, 1, 'approve');
    await t.decision('risk', ONE, 2, 'request-changes');
    const again = (name: Person, version = 3, id = ONE) =>
      t.call(name, 'POST', '/api/request/resubmit', { id, version, draft: falsePositive() });
    expect((await t.detail('dev', ONE)).canResubmit).toBe(true);
    expect((await t.detail('dev2', ONE)).canResubmit).toBe(false);
    expect(await again('dev2')).toEqual(refused(403, 'forbidden'));
    expect(await again('dev', 2)).toEqual(refused(409, 'changed-meanwhile'));
    expect(await again('dev', 3, 'EXC-2026-0009')).toEqual(refused(404, 'not-found'));
    expect(await again('dev')).toEqual(saved(4, 'pending-security'));
    const { stages, canResubmit } = await t.detail('dev', ONE);
    expect(stages.map((s) => s.by)).toEqual([undefined, undefined]);
    expect(canResubmit).toBe(false);
    expect(await again('dev', 4)).toEqual(refused(409, 'wrong-state'));

    await t.decision('sec', ONE, 4, 'request-changes');
    t.findings.splice(1, 1);
    expect(await again('dev', 5)).toEqual(refused(409, 'finding-closed'));
    expect(await t.decision('dev', ONE, 5, 'withdraw')).toEqual(saved(6, 'withdrawn'));
  });

  it('is not approved when its finding or its date is no longer the same', async () => {
    const t = setup();
    await t.create('dev');
    const [row] = t.findings;
    if (row === undefined) throw new Error('no finding');
    row.severity = 'high';
    expect(await t.decision('sec', ONE, 1, 'approve')).toEqual(refused(409, 'finding-changed'));
    row.severity = 'low';
    row.status = 'fixed';
    expect(await t.decision('sec', ONE, 1, 'approve')).toEqual(refused(409, 'finding-closed'));
    row.status = 'active';
    t.clock.now += 10 * DAY;
    expect(await t.decision('sec', ONE, 1, 'approve')).toEqual(refused(400, 'date-in-past'));
    expect((await t.detail('sec', ONE)).phase).toBe('pending-security');
    expect(await t.decision('sec', ONE, 1, 'reject')).toEqual(saved(2, 'rejected'));
  });

  it('explains the rule that was broken', async () => {
    const t = setup();
    const plan = { owner: 'Payments', ticket: 'https://example.test/1' };
    const { evidence, ...rest } = falsePositive();
    expect(evidence).toBe(LONG);
    const pending = { ...rest, ...plan, type: 'remediation-pending' };
    expect(await t.create('dev', 4, pending)).toEqual(refused(400, 'secret-not-acceptable'));
    expect(await t.create('dev', 2, { ...pending, expires: day(15) })).toEqual(
      refused(400, 'too-long'),
    );
    expect(await t.create('dev', 2, { ...pending, expires: day(0) })).toEqual(
      refused(400, 'date-in-past'),
    );
    expect(await t.create('dev', 3)).toEqual(refused(409, 'finding-closed'));
    expect(await t.create('dev', 9)).toEqual(refused(404, 'not-found'));
    expect(await t.create('dev', 1, falsePositive(), 9)).toEqual(refused(404, 'not-found'));
    // None of them took a number.
    expect(await t.create('dev')).toEqual(saved(1, 'pending-security'));
    const silent = { id: ONE, version: 1, action: 'approve' };
    expect(await t.call('sec', 'POST', '/api/request/decision', silent)).toEqual(
      refused(400, 'comment-required'),
    );
    expect(
      await t.call('dev', 'POST', '/api/request/decision', { ...silent, action: 'withdraw' }),
    ).toEqual(saved(2, 'withdrawn'));
  });
});

describe('two at the same time', () => {
  it('keeps one request over a finding', async () => {
    const t = setup();
    const results = await Promise.all([t.create('dev'), t.create('dev2'), t.create('sec')]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
    expect(await t.list('viewer')).toHaveLength(1);
    expect(await t.create('dev2')).toEqual(refused(409, 'already-open'));
    // From the other pipeline of the repository it is the same finding.
    t.findings.push(finding(2, 1));
    expect(await t.create('dev2', 1, falsePositive(), 2)).toEqual(refused(409, 'already-open'));
  });

  it('takes one decision over each version', async () => {
    const t = setup();
    await t.create('dev', 2);
    const results = await Promise.all([
      t.decision('sec', ONE, 1, 'approve'),
      t.decision('sec2', ONE, 1, 'reject'),
      t.decision('dev', ONE, 1, 'withdraw'),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 409, 409]);
    expect(await t.decision('sec2', ONE, 1, 'reject')).toEqual(refused(409, 'changed-meanwhile'));
    const { events } = await t.detail('sec', ONE);
    expect(events.map((e) => e.seq)).toEqual([1, 2]);
  });
});

describe('what the client sends', () => {
  it('cannot say facts: only the finding, the text and the version', async () => {
    const t = setup();
    const good = { pipeline: 'acme/Shop/1', fingerprint: print(2), draft: falsePositive() };
    const forged = {
      ...{ severity: 'low', repository: 'acme/Shop/other', id: 'EXC-2026-0999', renewals: 0 },
      ...{ requester: { subject: 'x' }, approvals: [{ stage: 'security' }], state: 'approved' },
      ...{
        target: { severity: 'low' },
        actor: { roles: ['RiskOwner'] },
        previous: 'x',
        version: 9,
      },
    };
    const bad = refused(400, 'invalid-request');
    for (const [key, value] of Object.entries(forged)) {
      const top = { ...good, [key]: value };
      expect(await t.call('dev', 'POST', '/api/requests', top), key).toEqual(bad);
      const inside = { ...good, draft: { ...good.draft, [key]: value } };
      expect(await t.call('dev', 'POST', '/api/requests', inside), key).toEqual(bad);
    }
    for (const fingerprint of ['*', '', `${print(2)}*`, print(2).slice(1), 'G'.repeat(32), 2]) {
      expect(await t.call('dev', 'POST', '/api/requests', { ...good, fingerprint })).toEqual(bad);
    }
    for (const body of [null, [], 'text', 1, {}]) {
      expect(await t.call('dev', 'POST', '/api/requests', JSON.stringify(body))).toEqual(bad);
    }
    expect(await t.list('dev')).toEqual([]);

    await t.call('dev', 'POST', '/api/requests', good);
    const decide = { id: ONE, version: 1, action: 'approve', comment: COMMENT };
    for (const patch of [
      { id: 'counter#2026' },
      { id: `last#acme/Shop/web#${print(2)}` },
      { version: '1' },
      { version: 0 },
      { version: 1.5 },
      { action: 'submit' },
      { action: 'constructor' },
      { comment: 'short' },
      { comment: 'x'.repeat(1001) },
      { stage: 'risk' },
      { roles: ['RiskOwner'] },
      { subject: subjectOf('risk') },
    ]) {
      const { status, body } = await t.call('sec', 'POST', '/api/request/decision', {
        ...decide,
        ...patch,
      });
      expect({ status, body }, JSON.stringify(patch)).toEqual(bad);
    }
    const again = { id: ONE, version: 1, draft: good.draft, target: { severity: 'low' } };
    expect(await t.call('dev', 'POST', '/api/request/resubmit', again)).toEqual(bad);
    for (const query of ['', '?id=', '?id=counter%232026', '?id=EXC-1-1']) {
      expect(await t.call('dev', 'GET', `/api/request${query}`), query).toEqual(bad);
    }
    expect((await t.call('dev', 'GET', '/api/request?id=EXC-2026-0404')).status).toBe(404);
    expect((await t.detail('dev', ONE)).version).toBe(1);
  });

  it('needs the CSRF token, this origin and JSON of a reasonable size', async () => {
    const t = setup();
    const body = { pipeline: 'acme/Shop/1', fingerprint: print(1), draft: falsePositive() };
    const post = (headers: Record<string, string | undefined>, text: unknown = body) =>
      t.call('dev', 'POST', '/api/requests', text, { headers });
    for (const headers of [
      { 'x-csrf-token': undefined },
      { 'x-csrf-token': 'a'.repeat(43) },
      { origin: undefined },
      { origin: 'https://evil.test' },
      { origin: 'null' },
    ]) {
      expect(await post(headers), JSON.stringify(headers)).toEqual(refused(403, 'csrf'));
    }
    for (const type of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'text/json'])
      expect(await post({ 'content-type': type }), type).toEqual(refused(415, 'json-only'));
    const bad = refused(400, 'invalid-request');
    expect(await post({}, '{"pipeline":')).toEqual(bad);
    expect(await post({}, '')).toEqual(bad);
    expect(await t.call('dev', 'POST', '/api/requests')).toEqual(bad);
    expect(await post({}, `${JSON.stringify(body)}${' '.repeat(20_000)}`)).toEqual(bad);
    expect(await t.list('dev')).toEqual([]);
    const type = 'Application/JSON; charset=utf-8';
    expect((await post({ 'content-type': type })).status).toBe(200);
  });

  it('hides unexpected errors', async () => {
    const t = setup();
    t.deps.store.nextNumber = () => Promise.reject(new Error('table shiftguard-requests'));
    expect(await t.create('dev')).toEqual(refused(500, 'internal'));
    t.deps.store.listPipelines = () =>
      Promise.resolve([{ ...pipeline(1), source: undefined as never }]);
    t.deps.store.lastRequest = () => Promise.resolve({ state: 'approved' } as never);
    expect(await t.create('dev')).toEqual(refused(500, 'internal'));
  });
});

describe('a finding in several pipelines of a repository', () => {
  it('is one request, over the repository and not over the pipeline', async () => {
    const t = setup();
    t.findings.push(finding(2, 3), finding(3, 1, { severity: 'critical' }));
    // Fixed in the pipeline that asks, open in the other one.
    await t.create('dev', 3);
    expect(await t.list('dev')).toMatchObject([
      { target: { pipeline: 'acme/Shop/2', repository: 'acme/Shop/web' } },
    ]);
    // Another repository has its own request and its own severity.
    expect((await t.create('dev', 1, falsePositive(), 3)).status).toBe(200);
    expect((await t.create('dev', 1, falsePositive(), 1)).status).toBe(200);
    expect((await t.list('dev')).map((r) => r.target.severity).sort()).toEqual([
      'critical',
      'low',
      'low',
    ]);
  });

  it('is as severe as in the worst of them, so nobody skips the risk owner', async () => {
    for (const [first, second] of [
      ['low', 'critical'],
      ['critical', 'low'],
    ] as const) {
      const t = setup();
      t.findings.splice(
        0,
        1,
        finding(1, 1, { severity: first }),
        finding(2, 1, { severity: second }),
      );
      await t.create('dev', 1, falsePositive(), 2);
      const [request] = await t.list('dev');
      expect(request?.target.severity, `${first} ${second}`).toBe('critical');
      expect(request?.stages, `${first} ${second}`).toHaveLength(2);
    }
  });

  it('is applied only when no pipeline has it active', async () => {
    const t = setup();
    await t.create('dev');
    t.findings.splice(0, 1, finding(1, 1, { status: 'suppressed' }), finding(2, 1));
    expect((await t.detail('dev', ONE)).finding?.status).toBe('active');
  });
});

describe('options', () => {
  const options = async (t: ReturnType<typeof setup>, n: number, p = 1) =>
    t.call(
      'dev',
      'GET',
      `/api/request/options?pipeline=acme/Shop/${String(p)}&fingerprint=${print(n)}`,
    );

  it('says beforehand what a finding admits and who decides', async () => {
    const t = setup();
    expect((await options(t, 2)).body).toMatchObject({
      ...{ renewals: 0, target: { severity: 'critical' } },
      types: [
        { type: 'false-positive', maxDays: 365, stages: ['security', 'risk'] },
        { type: 'remediation-pending', maxDays: 14 },
        { type: 'risk-acceptance', maxDays: 30 },
      ],
    });
    expect(((await options(t, 4)).body as RequestOptions).types).toHaveLength(1);
    expect(await options(t, 3)).toEqual(refused(409, 'finding-closed'));
    expect(await options(t, 9)).toEqual(refused(404, 'not-found'));
    expect(await options(t, 1, 9)).toEqual(refused(404, 'not-found'));
    expect((await t.call('dev', 'GET', '/api/request/options')).status).toBe(400);
  });

  it('agrees with what creating answers, through renewals', async () => {
    const t = setup();
    const { now } = t.clock;
    const ask = async () => (await options(t, 1)).body as RequestOptions;
    await t.create('dev', 1, falsePositive({ expires: day(20) }));
    expect((await ask()).current).toEqual({ id: ONE, phase: 'pending-security' });
    await t.decision('sec', ONE, 1, 'approve');
    expect((await ask()).current).toEqual({ id: ONE, phase: 'approved' });
    expect(await t.create('dev')).toEqual(refused(409, 'already-approved'));

    t.clock.now = now + 6 * DAY;
    const near = await ask();
    expect(near).toMatchObject({ renews: ONE, renewals: 1 });
    expect(near.current).toBeUndefined();
    const two = 'EXC-2026-0002';
    expect(await t.create('dev2')).toEqual(saved(1, 'pending-security', two));
    expect(await t.detail('sec', two)).toMatchObject({ renews: ONE, renewals: 1 });
    // Withdrawing does not start the count over.
    await t.decision('dev2', two, 1, 'withdraw');
    expect(await ask()).toMatchObject({ renewals: 1 });
    await t.create('dev', 1, falsePositive({ expires: day(12) }));
    expect(await t.detail('sec', 'EXC-2026-0003')).toMatchObject({ renewals: 1 });
  });
});

describe('sample data', () => {
  const sample = { sample: true };

  it('is read with the same rules, and never written', async () => {
    const t = setup();
    const { nextNumber, saveChange } = t.deps.store;
    let writes = 0;
    t.deps.store.nextNumber = (year) => ((writes += 1), nextNumber(year));
    t.deps.store.saveChange = (...args) => ((writes += 1), saveChange(...args));
    await t.create('dev');
    expect(writes).toBe(2);

    const { items } = (await t.call('all', 'GET', '/api/requests', undefined, sample))
      .body as RequestList;
    expect(items.map((r) => r.requester)).not.toContain('dev@example.test');
    const waiting = items.find((r) => r.waitsForMe);
    const posts = {
      '/api/requests': { pipeline: 'acme/Shop/1', fingerprint: print(2), draft: falsePositive() },
      '/api/request/decision': {
        ...{ id: waiting?.id, version: waiting?.version, action: 'approve', comment: COMMENT },
      },
      '/api/request/resubmit': { id: ONE, version: 1, draft: falsePositive() },
    };
    for (const [path, body] of Object.entries(posts)) {
      expect(await t.call('all', 'POST', path, body, sample), path).toEqual(
        refused(409, 'sample-data'),
      );
      // Even then, the token is checked first.
      const headers = { 'x-csrf-token': 'x' };
      expect((await t.call('all', 'POST', path, body, { ...sample, headers })).status).toBe(403);
    }
    expect(writes).toBe(2);
    expect(await t.list('dev')).toHaveLength(1);
    const { items: trail } = (await t.call('admin', 'GET', '/api/audit', undefined, sample))
      .body as AuditList;
    expect(trail.map((e) => e.by)).toContain('laura@example.com');
  });

  it('has requests in each state, whatever the day', async () => {
    for (const today of ['2026-12-25', '2027-01-05', '2028-02-29', '2027-03-28']) {
      const now = new Date(`${today}T23:30:00Z`);
      const store = { ...sampleStore(now), ...sampleRequests(now) };
      const deps = { store, now: () => now };
      const call = {
        ...{ query: new URLSearchParams(), body: undefined },
        actor: { subject: 'x', email: 'x@example.test', roles: [...ROLES] },
      };
      const run = REQUEST_ROUTES['GET /api/requests']?.run;
      const { items } = (await run?.(deps, call)) as RequestList;
      expect(items.map((r) => r.phase).sort(), today).toEqual([
        'approved',
        'changes-requested',
        'expiring-soon',
        'pending-risk',
        'pending-security',
        'rejected',
      ]);
      const { findings } = sampleData(now);
      for (const r of items) {
        const events = await store.listEvents(r.id);
        expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
        expect(events.at(-1)?.request).toEqual(await store.getRequest(r.id));
        const open = findings.find((f) => f.fingerprint === r.target.fingerprint);
        expect(open).toMatchObject({ status: 'active', severity: r.target.severity });
        expect(await store.lastRequest(r.target.repository, r.target.fingerprint)).toBeDefined();
      }
    }
  });

  it('gives a free number to the next request, also when the sample spans two years', async () => {
    for (const today of ['2026-12-25', '2027-01-05']) {
      const now = new Date(`${today}T12:00:00Z`);
      const store = sampleRequests(now);
      const year = now.getUTCFullYear();
      const id = `EXC-${String(year)}-${String(await store.nextNumber(year)).padStart(4, '0')}`;
      expect(await store.getRequest(id), id).toBeUndefined();
    }
  });
});

describe('what an approver has to know', () => {
  it('asks the risk owner when the repository changed the severity itself', async () => {
    const t = setup();
    t.findings.push(finding(1, 5, { severitySource: 'override' }));
    await t.create('dev', 5);
    expect(await t.detail('sec', ONE)).toMatchObject({
      target: { severity: 'low', severityOverridden: true },
      stages: [{ stage: 'security' }, { stage: 'risk' }],
    });
    expect(await t.decision('sec', ONE, 1, 'approve')).toEqual(saved(2, 'pending-risk'));
  });

  it('does not approve when the severity was overridden after asking', async () => {
    const t = setup();
    await t.create('dev');
    t.findings[0] = finding(1, 1, { severitySource: 'override' });
    expect(await t.decision('sec', ONE, 1, 'approve')).toEqual(refused(409, 'finding-changed'));
  });

  it('says that the pipeline applies it only when it is this one, in every pipeline', async () => {
    const t = setup();
    await t.create('dev');
    await t.decision('sec', ONE, 1, 'approve');
    const applied = async () => (await t.detail('dev', ONE)).finding?.applied;
    expect(await applied()).toBe(false);
    const mine = { status: 'suppressed', exceptionId: ONE } as const;
    t.findings[0] = finding(1, 1, { ...mine, exceptionId: 'EXC-2026-0999' });
    expect(await applied()).toBe(false);
    t.findings[0] = finding(1, 1, mine);
    expect(await applied()).toBe(true);
    t.findings.push(finding(2, 1, { status: 'suppressed' }));
    expect(await applied()).toBe(false);
  });
});
