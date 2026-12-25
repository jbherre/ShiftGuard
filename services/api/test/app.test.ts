import { describe, expect, it } from 'vitest';
import type { Role } from '@shiftguard/core/roles';
import { handleRequest, type AppDeps } from '../src/app.js';
import { LoginError, decodeAttempt, encodeAttempt, newAttempt } from '../src/auth/oidc.js';
import { IDLE_SECONDS, SESSION_SECONDS, newSession, type Session } from '../src/auth/session.js';
import { portalConfigSchema } from '../src/config.js';
import { parseCookies, type Request } from '../src/http.js';
import type { FindingRow, PipelineRow } from '../src/queries.js';
import { codeUrl, repositoryOf } from '../src/repositories.js';
import { memoryRequests } from '../src/requests.js';

const ORIGIN = 'https://portal.example.test';
const config = portalConfigSchema.parse({
  origin: ORIGIN,
  issuer: 'https://issuer.example.test/pool',
  loginUrl: 'https://login.example.test',
  clientId: 'client-1',
});
const START = Date.parse('2026-12-21T12:00:00Z');
const counts = { critical: 0, high: 1, medium: 0, low: 1, info: 0 };

const pipeline = (id: string): PipelineRow => ({
  pipeline: `acme/Shop/${id}`,
  buildId: 5,
  generatedAt: '2026-12-20T00:00:00Z',
  gate: id === '1' ? 'failed' : 'passed',
  threshold: 'high',
  blocking: 1,
  bySeverity: counts,
  tools: ['trivy'],
  active: 2,
  suppressed: 0,
  updatedAt: '2026-12-20T00:00:00Z',
});
const finding = (p: string, n: number, patch: Partial<FindingRow> = {}): FindingRow => ({
  pipeline: `acme/Shop/${p}`,
  fingerprint: String(n).padStart(32, '0'),
  status: 'active',
  severity: 'low',
  tool: 'trivy',
  ruleId: `CVE-${String(n)}`,
  title: `Problem ${String(n)}`,
  firstSeen: '2026-12-01T00:00:00Z',
  lastSeen: '2026-12-20T00:00:00Z',
  ...patch,
});

function setup(roles: Role[] = ['Viewer']) {
  const sessions = new Map<string, Session>();
  const logs: string[] = [];
  const clock = { now: START };
  const pipelines = [pipeline('1'), pipeline('2')];
  const findings = [
    finding('1', 1),
    finding('1', 2, { severity: 'critical', file: 'src/Login.ts' }),
    finding('2', 3, { severity: 'high', tool: 'checkov' }),
    finding('2', 4, { status: 'fixed', fixedAt: '2026-12-10T00:00:00Z' }),
    finding('2', 5, { status: 'suppressed' }),
  ];
  let touches = 0;
  const deps: AppDeps = {
    config,
    store: {
      ...memoryRequests(),
      getSession: (id) => Promise.resolve(sessions.get(id)),
      putSession: (s) => Promise.resolve(void sessions.set(s.id, s)),
      touchSession: (id, lastUsed) => {
        touches += 1;
        const s = sessions.get(id);
        if (s !== undefined) sessions.set(id, { ...s, lastUsed });
        return Promise.resolve();
      },
      setDataSource: (id, dataSource) => {
        const s = sessions.get(id);
        if (s !== undefined) sessions.set(id, { ...s, dataSource });
        return Promise.resolve();
      },
      deleteSession: (id) => Promise.resolve(void sessions.delete(id)),
      listPipelines: () => Promise.resolve(pipelines),
      listScans: (p) => Promise.resolve(pipelines.filter((x) => x.pipeline === p)),
      listFindings: (p) => Promise.resolve(findings.filter((f) => f.pipeline === p)),
      getFinding: (p, f) =>
        Promise.resolve(findings.find((x) => x.pipeline === p && x.fingerprint === f)),
    },
    login: (_attempt, code) =>
      code === 'good'
        ? Promise.resolve({ subject: 'u1', email: 'ana@example.test', roles })
        : Promise.reject(code === 'down' ? new Error('ECONNRESET') : new LoginError('bad code')),
    now: () => new Date(clock.now),
    log: (message, fields) => logs.push(JSON.stringify({ message, ...fields })),
  };
  const { token, session } = newSession(
    { subject: 'u1', email: 'ana@example.test', roles },
    START / 1000,
  );
  sessions.set(session.id, session);

  const send = (
    method: string,
    target: string,
    options: { cookies?: Record<string, string>; headers?: Record<string, string> } = {},
  ) => {
    const url = new URL(target, ORIGIN);
    const request: Request = {
      method,
      path: url.pathname,
      query: url.searchParams,
      headers: options.headers ?? {},
      cookies: new Map(Object.entries(options.cookies ?? { '__Host-sg_session': token })),
    };
    return handleRequest(deps, request);
  };
  const get = async (target: string) => {
    const r = await send('GET', target);
    return { status: r.status, body: JSON.parse(r.body ?? 'null') as never };
  };
  return {
    deps,
    sessions,
    session,
    pipelines,
    findings,
    logs,
    clock,
    send,
    get,
    touches: () => touches,
  };
}

describe('authentication', () => {
  it('answers 401 without a live session, on every route', async () => {
    const t = setup();
    for (const path of ['/api/auth/me', '/api/overview', '/api/findings', '/api/nothing']) {
      expect((await t.send('GET', path, { cookies: {} })).status, path).toBe(401);
      const guess = { '__Host-sg_session': 'a'.repeat(43) };
      expect((await t.send('GET', path, { cookies: guess })).status, path).toBe(401);
    }
    // The stored id is a hash: it does not work as a cookie.
    const stolen = { '__Host-sg_session': t.session.id.slice(0, 43) };
    expect((await t.send('GET', '/api/auth/me', { cookies: stolen })).status).toBe(401);
  });

  it('expires idle sessions, and active ones at their absolute limit', async () => {
    const idle = setup();
    idle.clock.now += IDLE_SECONDS * 1000;
    expect((await idle.send('GET', '/api/auth/me')).status).toBe(401);

    const busy = setup();
    const step = (IDLE_SECONDS - 60) * 1000;
    let alive = 0;
    while (busy.clock.now - START < (SESSION_SECONDS + 3600) * 1000) {
      busy.clock.now += step;
      if ((await busy.send('GET', '/api/auth/me')).status !== 200) break;
      alive = busy.clock.now - START;
    }
    expect(alive).toBeGreaterThan((SESSION_SECONDS - IDLE_SECONDS) * 1000);
    expect(alive).toBeLessThan(SESSION_SECONDS * 1000);
  });

  it('writes the last use at most every few minutes', async () => {
    const t = setup();
    await t.send('GET', '/api/auth/me');
    expect(t.touches()).toBe(0);
    t.clock.now += 6 * 60_000;
    await t.send('GET', '/api/auth/me');
    await t.send('GET', '/api/auth/me');
    expect(t.touches()).toBe(1);
  });
});

describe('login flow', () => {
  it('logs in with a new hardened session and returns to the page', async () => {
    const t = setup();
    const start = await t.send('GET', '/api/auth/login?returnTo=/findings', { cookies: {} });
    expect(start.status).toBe(302);
    const cookies = parseCookies((start.cookies ?? []).map((c) => c.split(';')[0] ?? ''));
    const raw = cookies.get('__Host-sg_login') ?? '';
    const state = decodeAttempt(raw)?.state ?? '';
    expect(new URL(start.headers['location'] ?? '').searchParams.get('state')).toBe(state);

    const end = await t.send('GET', `/api/auth/callback?code=good&state=${state}`, {
      cookies: { '__Host-sg_login': raw, '__Host-sg_session': 'planted-by-an-attacker' },
    });
    expect(end.headers['location']).toBe('/findings');
    expect(end.cookies?.[0]).toMatch(
      /^__Host-sg_session=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=14400$/,
    );
    expect(end.cookies?.[1]).toMatch(/^__Host-sg_login=; .*Max-Age=0$/);
    expect(t.sessions.size).toBe(2);
    expect(end.headers['cache-control']).toBe('no-store');
  });

  it('refuses callbacks it did not start, and failed logins', async () => {
    const t = setup();
    const attempt = newAttempt('/');
    const cookies = { '__Host-sg_login': encodeAttempt(attempt) };
    const cases: [string, Record<string, string>][] = [
      ['code=good&state=other', cookies],
      [`code=good&state=${attempt.state}`, {}],
      [`error=access_denied&state=${attempt.state}`, cookies],
      [`code=bad&state=${attempt.state}`, cookies],
      [`code=down&state=${attempt.state}`, cookies],
    ];
    for (const [query, c] of cases) {
      const r = await t.send('GET', `/api/auth/callback?${query}`, { cookies: c });
      expect(r.headers['location'], query).toBe('/?login=failed');
      expect(
        r.cookies?.some((x) => x.startsWith('__Host-sg_session')),
        query,
      ).toBe(false);
    }
    expect(t.sessions.size).toBe(1);
    expect(t.logs.join()).not.toContain('ECONNRESET');
  });

  it('logs out only with the CSRF token and the right origin', async () => {
    const t = setup();
    const csrf = { 'x-csrf-token': t.session.csrf };
    for (const headers of [
      {},
      csrf,
      { ...csrf, origin: 'https://evil.test' },
      { origin: ORIGIN },
    ]) {
      expect((await t.send('POST', '/api/auth/logout', { headers })).status).toBe(403);
    }
    const ok = await t.send('POST', '/api/auth/logout', { headers: { ...csrf, origin: ORIGIN } });
    expect(ok.status).toBe(200);
    expect(ok.body).toContain('login.example.test/logout');
    expect((await t.send('GET', '/api/auth/me')).status).toBe(401);
  });
});

describe('authorization', () => {
  const routes = [
    '/api/overview',
    '/api/pipelines',
    '/api/repositories',
    '/api/repository?id=?acme/Shop/1',
    '/api/pipeline?pipeline=acme/Shop/1',
    '/api/scans?pipeline=acme/Shop/1',
    '/api/findings',
    `/api/finding?pipeline=acme/Shop/1&fingerprint=${'1'.padStart(32, '0')}`,
  ];

  it('lets every role read, and nobody without one', async () => {
    for (const role of ['Viewer', 'Developer', 'SecurityApprover', 'RiskOwner', 'Admin'] as const) {
      const t = setup([role]);
      for (const r of routes) expect((await t.get(r)).status, `${role} ${r}`).toBe(200);
    }
    const nobody = setup([]);
    for (const r of routes) expect((await nobody.get(r)).status, r).toBe(403);
    // They can still see who they are, so the page can explain it.
    expect((await nobody.get('/api/auth/me')).status).toBe(200);
  });

  it('lets only administrators manage the portal', async () => {
    for (const role of ['Viewer', 'Developer', 'SecurityApprover', 'RiskOwner'] as const) {
      const t = setup([role]);
      expect((await t.get('/api/admin')).status, role).toBe(403);
      const headers = { 'x-csrf-token': t.session.csrf, origin: ORIGIN };
      const change = await t.send('POST', '/api/admin/data?source=sample', { headers });
      expect(change.status, role).toBe(403);
    }
  });

  it('has no other routes', async () => {
    const t = setup(['Admin']);
    for (const path of ['/api/nothing', '/api/constructor', '/api/overview/']) {
      expect((await t.get(path)).status, path).toBe(404);
    }
  });
});

describe('queries', () => {
  it('summarizes the posture', async () => {
    const { body } = await setup().get('/api/overview');
    expect(body).toMatchObject({
      pipelines: 2,
      failing: 1,
      active: { critical: 1, high: 1, medium: 0, low: 1, info: 0 },
      suppressed: 1,
      timeToFix: { low: { fixed: 1, meanDays: 9, p90Days: 9 } },
    });
    expect((body as { trend: unknown[] }).trend).toHaveLength(30);
  });

  it('filters, sorts by severity and pages', async () => {
    const t = setup();
    const rules = async (query: string) => {
      const { body } = await t.get(`/api/findings${query}`);
      const list = body as { total: number; items: { ruleId: string }[] };
      return [list.total, ...list.items.map((f) => f.ruleId)];
    };
    expect(await rules('')).toEqual([3, 'CVE-2', 'CVE-3', 'CVE-1']);
    expect(await rules('?limit=1&offset=1')).toEqual([3, 'CVE-3']);
    expect(await rules('?severity=critical,high')).toEqual([2, 'CVE-2', 'CVE-3']);
    expect(await rules('?tool=checkov')).toEqual([1, 'CVE-3']);
    expect(await rules('?q=login')).toEqual([1, 'CVE-2']);
    expect(await rules('?status=fixed,suppressed&pipeline=acme/Shop/2')).toEqual([
      2,
      'CVE-4',
      'CVE-5',
    ]);
  });

  it('rejects invalid parameters', async () => {
    const t = setup();
    for (const path of [
      '/api/findings?severity=huge',
      '/api/findings?limit=5000',
      '/api/findings?offset=-1',
      '/api/scans',
      '/api/finding?pipeline=acme/Shop/1&fingerprint=../x',
    ]) {
      expect((await t.get(path)).status, path).toBe(400);
    }
    const missing = `/api/finding?pipeline=acme/Shop/1&fingerprint=${'9'.repeat(32)}`;
    expect((await t.get(missing)).status).toBe(404);
  });

  it('draws a lane per repository and plans the fixes, by the policy of each pipeline', async () => {
    const t = setup();
    const { body } = await t.get('/api/overview');
    expect(body).toMatchObject({
      lanes: [
        { id: '?acme/Shop/1', active: 2, blocking: 1, cells: [{ blocks: true }, {}] },
        { id: '?acme/Shop/2', active: 1, blocking: 1 },
      ],
      fixes: [
        { kind: 'config', name: 'src/Login.ts', unblocks: 1 },
        { unblocks: 1 },
        { unblocks: 0 },
      ],
      // Critical: seven days since 1 December.
      due: [{ ruleId: 'CVE-2', dueAt: '2026-12-08T00:00:00.000Z' }, {}, {}],
    });
  });

  it('shows one pipeline with its fixes and scan history', async () => {
    const t = setup();
    const { body } = await t.get('/api/pipeline?pipeline=acme/Shop/1');
    expect(body).toMatchObject({
      lane: { pipeline: 'acme/Shop/1', blocking: 1 },
      history: [{ buildId: 5, blocking: 1, gate: 'failed' }],
    });
    expect((body as { fixes: unknown[] }).fixes).toHaveLength(2);
    expect((await t.get('/api/pipeline?pipeline=other')).status).toBe(404);
  });

  it('groups findings by the change that closes them', async () => {
    const t = setup();
    const { body } = await t.get('/api/findings?group=fix&status=active,suppressed&limit=2');
    expect(body).toMatchObject({
      total: 4,
      blocking: 2,
      totalGroups: 4,
      tools: ['checkov', 'trivy'],
      groups: [
        { total: 1, blocking: 1, items: [{ ruleId: 'CVE-2', blocks: true }] },
        { total: 1, blocking: 1, items: [{ ruleId: 'CVE-3' }] },
      ],
    });
  });

  it('explains one finding with the fix of its group', async () => {
    const t = setup();
    const { body } = await t.get(
      `/api/finding?pipeline=acme/Shop/1&fingerprint=${'2'.padStart(32, '0')}`,
    );
    expect(body).toMatchObject({ blocks: true, fix: { kind: 'config', closes: 1 } });
  });

  it('hides internal errors', async () => {
    const t = setup();
    t.deps.store.listPipelines = () => Promise.reject(new Error('table shiftguard-pipelines'));
    const r = await t.get('/api/pipelines');
    expect(r).toEqual({ status: 500, body: { error: 'internal' } });
    expect(t.logs.join()).toContain('shiftguard-pipelines');
  });
});

describe('repositories', () => {
  const COMMIT = 'c'.repeat(40);
  /** Pipelines 1 and 2 scan the same repository, and both find problem 1. */
  const shared = () => {
    const t = setup(['Admin']);
    const source = { repository: 'web', provider: 'azure-repos', commit: COMMIT } as const;
    t.pipelines.forEach((p, i) => {
      p.source = { ...source, pipeline: `web-${String(i + 1)}` };
    });
    t.findings.push(
      finding('2', 1, { status: 'fixed', fixedAt: '2026-12-02T00:00:00Z' }),
      finding('2', 2, { severity: 'critical', file: 'src/Login.ts', startLine: 7 }),
    );
    return t;
  };

  it('counts once what several pipelines of a repository find', async () => {
    const { get } = shared();
    const { body } = await get('/api/repositories');
    expect(body).toMatchObject({
      items: [
        {
          ...{ id: 'acme/Shop/web', name: 'web', project: 'acme/Shop' },
          // 1 (still open in pipeline 1), 2 and 3.
          ...{ active: 3, blocking: 2, suppressed: 1, files: 1, threshold: 'high' },
          pipelines: [{ pipeline: 'acme/Shop/1' }, { pipeline: 'acme/Shop/2' }],
        },
      ],
    });
    expect((await get('/api/overview')).body).toMatchObject({
      active: { critical: 1, high: 1, low: 1 },
      lanes: [{ id: 'acme/Shop/web', active: 3 }],
    });
  });

  it('shows its vulnerable files with a link to the scanned line', async () => {
    const { get } = shared();
    const { body } = await get('/api/repository?id=acme/Shop/web');
    expect(body).toMatchObject({
      pipelines: [{}, {}],
      files: [{ file: 'src/Login.ts', active: 1, blocking: 1 }],
    });
    const fingerprint = '2'.padStart(32, '0');
    const one = await get(`/api/finding?pipeline=acme/Shop/2&fingerprint=${fingerprint}`);
    expect(one.body).toMatchObject({
      blocks: true,
      repository: 'acme/Shop/web',
      pipelines: ['acme/Shop/1', 'acme/Shop/2'],
      fix: { closes: 1, total: 1 },
      codeUrl:
        'https://dev.azure.com/acme/Shop/_git/web?path=%2Fsrc%2FLogin.ts' +
        `&version=GC${COMMIT}&line=7&lineEnd=8&lineStartColumn=1&lineEndColumn=1`,
    });
    expect((await get('/api/repository?id=other')).status).toBe(404);
    expect((await get('/api/repository')).status).toBe(400);
  });

  it('filters findings by repository', async () => {
    const { get } = shared();
    const { body } = await get('/api/findings?repository=acme/Shop/web');
    expect(body).toMatchObject({ total: 3, items: [{ repository: 'acme/Shop/web' }, {}, {}] });
    expect((await get('/api/findings?repository=other')).body).toMatchObject({ total: 0 });
  });

  it('links only to hosts it knows, with every part escaped', () => {
    const from = (source: PipelineRow['source']) => ({ pipeline: 'acme/My Shop/1', source });
    const f = finding('1', 1, { file: './a b/#x.ts', startLine: 3 });
    const github = { repository: 'acme/web', provider: 'github', commit: COMMIT } as const;
    expect(codeUrl(from(github), f)).toBe(
      `https://github.com/acme/web/blob/${COMMIT}/a%20b/%23x.ts#L3`,
    );
    expect(repositoryOf(from(github)).id).toBe('github.com/acme/web');
    const azure = codeUrl(from({ ...github, provider: 'azure-repos' }), f);
    expect(azure).toContain(
      'https://dev.azure.com/acme/My%20Shop/_git/acme%2Fweb?path=%2Fa%20b%2F%23x.ts',
    );
    expect(codeUrl(from({ repository: 'web', commit: COMMIT }), f)).toBeUndefined();
    expect(codeUrl(from({ repository: 'web', provider: 'github' }), f)).toBeUndefined();
    expect(codeUrl(from(github), { ...f, status: 'fixed' })).toBeUndefined();
    const whole = finding('1', 1, { file: 'x.ts' });
    expect(codeUrl(from(github), whole)).not.toContain('#L');
    expect(codeUrl(from({ ...github, provider: 'azure-repos' }), whole)).not.toContain('line=');
  });
});

describe('sample data', () => {
  it('changes only the session of the administrator who asked, never the real tables', async () => {
    const t = setup(['Admin']);
    const headers = { 'x-csrf-token': t.session.csrf, origin: ORIGIN };
    const change = (source: string, h = headers) =>
      t.send('POST', `/api/admin/data?source=${source}`, { headers: h });
    expect((await change('sample', { ...headers, origin: 'https://evil.test' })).status).toBe(403);
    expect((await change('other')).status).toBe(400);
    expect((await t.get('/api/auth/me')).body).toMatchObject({ data: 'real' });

    expect((await change('sample')).status).toBe(200);
    expect((await t.get('/api/auth/me')).body).toMatchObject({ data: 'sample' });
    const { body } = await t.get('/api/repositories');
    expect((body as { items: { name: string }[] }).items.map((r) => r.name)).toContain(
      'platform-infra',
    );
    const first = (await t.get('/api/findings?limit=1')).body as {
      items: { pipeline: string; fingerprint: string }[];
    };
    const { pipeline: from = '', fingerprint = '' } = first.items[0] ?? {};
    const one = await t.get(`/api/finding?pipeline=${from}&fingerprint=${fingerprint}`);
    expect(one.body).toMatchObject({ codeUrl: expect.stringContaining('/ShiftGuard/') as string });
    // The administration page always tells the truth.
    expect((await t.get('/api/admin')).body).toMatchObject({
      data: 'sample',
      pipelines: [{ pipeline: 'acme/Shop/1' }, { pipeline: 'acme/Shop/2' }],
    });

    await change('real');
    expect((await t.get('/api/pipelines')).body).toMatchObject({
      items: [{ pipeline: 'acme/Shop/1' }, { pipeline: 'acme/Shop/2' }],
    });
    expect(t.logs.join()).toContain('data source changed');
  });
});
