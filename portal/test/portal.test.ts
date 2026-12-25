// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_DRAFT, NO_FILTERS, type RequestDraft } from '@shiftguard/design';
import {
  findingId,
  namesOf,
  repositoryName,
  repositoryNames,
  summaryLane,
  toRepositoryLane,
  parseFindingId,
  pipelineName,
  toGroups,
  toLane,
  toViews,
} from '../src/adapt.js';
import {
  ApiError,
  createQueryClient,
  findingsQuery,
  loginUrl,
  meQuery,
  overviewQuery,
  searchQuery,
  repositoriesQuery,
  repositoryQuery,
  setData,
  signOut,
  auditQuery,
  become,
  createRequest,
  decideRequest,
  isReadOnly,
  problemOf,
  refreshRequests,
  requestOptionsQuery,
  requestQuery,
  requestsQuery,
  resubmitRequest,
  type Me,
} from '../src/api.js';
import { dropDraft, dropDrafts, saveDraft, savedDraft } from '../src/drafts.js';
import {
  askSearch,
  filterSearch,
  oneSearch,
  requestSearch,
  requestsSearch,
  rootSearch,
  toFilters,
  toSearch,
} from '../src/search.js';
import type { FindingsPage, PipelineDetail, RepositorySummary } from '@shiftguard/api/types';

const FINGERPRINT = 'a'.repeat(32);

describe('address', () => {
  it('drops what it does not know instead of breaking the page', () => {
    expect(filterSearch.parse({ status: 'nope', group: 1, q: 'x'.repeat(500) })).toEqual({});
    expect(rootSearch.parse({ login: 'ok', finding: 'a~b' })).toEqual({ finding: 'a~b' });
    expect(oneSearch.parse({})).toEqual({ id: '' });
    // The router reads numbers as numbers: a search for a year is still text.
    expect(filterSearch.parse({ q: 2024 })).toEqual({ q: '2024' });
  });

  it('goes to filters and back, keeping only what differs from the default', () => {
    expect(toFilters({})).toEqual(NO_FILTERS);
    expect(Object.values(toSearch(NO_FILTERS)).every((v) => v === undefined)).toBe(true);
    const search = { q: 'qs', severity: 'critical,high', status: 'all', group: 'none' } as const;
    expect(toSearch(toFilters(search))).toEqual({
      ...search,
      tool: undefined,
      repository: undefined,
    });
    expect(toFilters({ severity: 'high,bogus,critical' }).severity).toEqual(['critical', 'high']);
  });

  it('identifies a finding by pipeline and fingerprint', () => {
    const id = findingId('acme/My ~ shop/7', FINGERPRINT);
    expect(parseFindingId(id)).toEqual({ pipeline: 'acme/My ~ shop/7', fingerprint: FINGERPRINT });
    expect(parseFindingId('no-pipeline')).toBeUndefined();
    expect(parseFindingId('acme/1~../../secret')).toBeUndefined();
    expect(parseFindingId(`~${FINGERPRINT}`)).toBeUndefined();
  });
});

describe('adapting the API', () => {
  const named = { pipeline: 'acme/Shop/7', source: { pipeline: 'payments' } };
  const lane = {
    ...named,
    cells: [],
    hidden: { blocking: 0, passing: 0 },
    closes: {},
    active: 0,
    blocking: 0,
    gate: 'failed',
  } as unknown as PipelineDetail['lane'];

  it('names a pipeline, also when the report did not carry its name', () => {
    expect(pipelineName(named)).toBe('payments');
    expect(pipelineName({ pipeline: 'acme/Shop/7' })).toBe('Shop #7');
  });

  it('names a repository, or its pipeline when the reports do not say it', () => {
    const known = { name: 'web', pipelines: [named] } as unknown as RepositorySummary;
    const unknown = { pipelines: [{ pipeline: 'acme/Shop/7' }] } as unknown as RepositorySummary;
    expect(repositoryName(known)).toBe('web');
    expect(repositoryName(unknown)).toBe('Shop #7');
    expect(namesOf([named]).get('acme/Shop/7')).toBe('payments');
    expect(toRepositoryLane({ ...known, active: 4 }, 'sub')).toMatchObject({
      ...{ label: 'web', sub: 'sub', total: 4, cells: [] },
    });
    expect(summaryLane({ ...lane, gate: 'failed' } as never).scannerFailed).toBe(true);
  });

  it('knows a gate closed without findings means a failed scanner', () => {
    expect(toLane(lane).scannerFailed).toBe(true);
    expect(toLane({ ...lane, blocking: 2 }).scannerFailed).toBe(false);
  });

  it('reads pages of findings or of groups', () => {
    const item = { pipeline: 'acme/Shop/7', fingerprint: FINGERPRINT, repository: 'acme/Shop/web' };
    const names = repositoryNames([
      { id: 'acme/Shop/web', name: 'web', pipelines: [named] } as unknown as RepositorySummary,
    ]);
    const flat = [{ items: [item] }] as unknown as FindingsPage[];
    const grouped = [{ groups: [{ fix: {}, items: [item] }] }] as unknown as FindingsPage[];
    expect(toViews(flat, names)[0]).toMatchObject({
      id: `acme/Shop/7~${FINGERPRINT}`,
      repository: 'web',
    });
    expect(toViews(grouped, names)).toEqual([]);
    expect(toGroups(grouped, new Map())[0]?.items[0]?.repository).toBe('acme/Shop/web');
    expect(toGroups(flat, names)).toEqual([]);
  });
});

describe('API client', () => {
  const calls: [string, RequestInit][] = [];
  const answer = (status: number, body: unknown = {}) => {
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    });
  };
  afterEach(() => {
    vi.unstubAllGlobals();
    calls.length = 0;
  });

  it('says nobody is signed in only on 401', async () => {
    const client = createQueryClient();
    answer(401);
    await expect(client.query(meQuery)).resolves.toBeNull();
    client.clear();
    answer(403);
    await expect(client.query(meQuery)).rejects.toThrow(ApiError);
  });

  it('closes the page session when any request answers 401', async () => {
    const client = createQueryClient();
    client.setQueryData(meQuery.queryKey, {
      email: 'a',
      roles: [],
      csrf: 'c',
      expiresAt: 1,
      data: 'real',
    });
    answer(401);
    await expect(client.query(overviewQuery)).rejects.toThrow('401');
    expect(client.getQueryData(meQuery.queryKey)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('sends only the filters in use and asks for the next page while there is one', async () => {
    const client = createQueryClient();
    answer(200, { total: 60, items: [] });
    const filters = { ...NO_FILTERS, q: 'a&b', status: 'all', group: 'none' } as const;
    const options = findingsQuery(filters);
    await client.infiniteQuery(options);
    const url = new URL(calls[0]?.[0] ?? '', 'https://x.test');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: 'a&b',
      status: 'active,suppressed,fixed',
      group: 'none',
      limit: '50',
      offset: '0',
    });
    const page = { total: 60, items: [] } as unknown as FindingsPage;
    expect(options.getNextPageParam(page, [], 0, [])).toBe(50);
    expect(options.getNextPageParam(page, [], 50, [])).toBeUndefined();
    const groups = { total: 60, totalGroups: 20, groups: [] } as unknown as FindingsPage;
    expect(findingsQuery(NO_FILTERS).getNextPageParam(groups, [], 0, [])).toBeUndefined();
  });

  it('does not search until there is something to search for', async () => {
    expect(searchQuery('a').enabled).toBe(false);
    answer(200, { total: 1, items: [{ ruleId: 'CVE-1' }] });
    await expect(createQueryClient().query(searchQuery('cve'))).resolves.toHaveLength(1);
  });

  it('signs out with the CSRF token, and signs in keeping the page', async () => {
    answer(200, { location: 'https://login.test/logout' });
    const me = { email: 'a', roles: [], csrf: 'token-1', expiresAt: 1, data: 'real' as const };
    await expect(signOut(me)).resolves.toBe('https://login.test/logout');
    const [, init] = calls[0] ?? [];
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'x-csrf-token': 'token-1' },
    });
    expect(loginUrl('/findings?q=a&b=1')).toBe(
      '/api/auth/login?returnTo=%2Ffindings%3Fq%3Da%26b%3D1',
    );
  });

  it('asks for repositories, and changes the data with the CSRF token', async () => {
    const client = createQueryClient();
    answer(200, { items: [] });
    await client.query(repositoriesQuery);
    await client.query(repositoryQuery('acme/Shop/my web'));
    const me = { email: 'a', roles: [], csrf: 'token-2', expiresAt: 1, data: 'real' as const };
    await setData(me, 'sample');
    await client.infiniteQuery(findingsQuery(NO_FILTERS, { repository: 'acme/Shop/web' }));
    expect(calls.map(([url]) => url.split('&')[0])).toEqual([
      '/api/repositories',
      '/api/repository?id=acme%2FShop%2Fmy+web',
      '/api/admin/data?source=sample',
      '/api/findings?repository=acme%2FShop%2Fweb',
    ]);
    expect(calls[2]?.[1]).toMatchObject({
      method: 'POST',
      headers: { 'x-csrf-token': 'token-2' },
    });
  });
});

describe('requests', () => {
  const me: Me = { email: 'a', roles: ['Developer'], csrf: 'token-3', expiresAt: 1, data: 'real' };
  const draft: RequestDraft = {
    type: 'false-positive',
    reason: 'Está en una librería que no se usa.',
    evidence: 'Only the date parser is imported.',
    expires: '2027-01-20',
  };
  const calls: [string, RequestInit][] = [];
  const answer = (status: number, body: string) => {
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return Promise.resolve(new Response(body, { status }));
    });
  };
  afterEach(() => {
    vi.unstubAllGlobals();
    calls.length = 0;
  });

  it('are sent as JSON with the CSRF token and the hash of the exact body', async () => {
    answer(200, '{"id":"EXC-2026-0001","version":1,"state":"pending-security"}');
    await createRequest(me, { pipeline: 'acme/Shop/7', fingerprint: FINGERPRINT, draft });
    await resubmitRequest(me, { id: 'EXC-2026-0001', version: 2, draft });
    await decideRequest(me, { id: 'EXC-2026-0001', version: 3, action: 'withdraw' });
    expect(calls.map(([url]) => url)).toEqual([
      '/api/requests',
      '/api/request/resubmit',
      '/api/request/decision',
    ]);
    const { createHash } = await import('node:crypto');
    for (const [, { method, body, headers }] of calls) {
      expect(method).toBe('POST');
      expect(headers).toMatchObject({
        'content-type': 'application/json',
        'x-csrf-token': 'token-3',
        'x-amz-content-sha256': createHash('sha256')
          .update(body as string)
          .digest('hex'),
      });
    }
  });

  it('say which rule was broken, or that the service failed', async () => {
    const decide = () => decideRequest(me, { id: 'EXC-2026-0001', version: 1, action: 'approve' });
    const problem = () => decide().then(() => 'none', problemOf);
    answer(403, '{"error":"own-request"}');
    expect(await problem()).toBe('own-request');
    answer(403, '<html>CloudFront</html>');
    expect(await problem()).toBe('failed');
    answer(500, 'null');
    expect(await problem()).toBe('failed');
    answer(500, '{"error":7}');
    expect(await problem()).toBe('failed');
    expect(problemOf(new TypeError('offline'))).toBe('failed');
  });

  it('are read, and read again after a change', async () => {
    const client = createQueryClient();
    answer(200, '{"items":[],"limit":200}');
    await client.query(requestsQuery);
    await client.query(requestQuery('EXC-2026-0001'));
    await client.query(requestOptionsQuery('acme/Shop/7', FINGERPRINT));
    await client.query(auditQuery);
    expect(calls.map(([url]) => url)).toEqual([
      '/api/requests',
      '/api/request?id=EXC-2026-0001',
      `/api/request/options?pipeline=acme%2FShop%2F7&fingerprint=${FINGERPRINT}`,
      '/api/audit',
    ]);
    await refreshRequests(client);
    const stale = client.getQueryCache().getAll();
    expect(stale.map((q) => q.state.isInvalidated)).toEqual([true, true, true, true]);
  });

  it('close the page session when the write answers 401', async () => {
    const client = createQueryClient();
    client.setQueryData(meQuery.queryKey, me);
    answer(401, '{"error":"signed-out"}');
    const mutation = client.getMutationCache().build(client, {
      mutationFn: () => decideRequest(me, { id: 'EXC-2026-0001', version: 1, action: 'approve' }),
    });
    await expect(mutation.execute(undefined)).rejects.toThrow('401');
    expect(client.getQueryData(meQuery.queryKey)).toBeNull();
  });

  it('cannot be changed over the sample of an administrator', async () => {
    expect(isReadOnly(me)).toBe(false);
    expect(isReadOnly({ ...me, data: 'sample' })).toBe(true);
    // Only the demo changes who one is.
    await expect(become('RiskOwner')).resolves.toBeUndefined();
  });

  it('keep their address clean', () => {
    expect(requestsSearch.parse({ view: 'mine', state: 'expired' })).toEqual({
      view: 'mine',
      state: 'expired',
    });
    expect(requestsSearch.parse({ view: 'x', state: 'y' })).toEqual({});
    expect(requestSearch.parse({})).toEqual({ id: '' });
    expect(askSearch.parse({ fingerprint: 'x'.repeat(40), pipeline: 'a/b/1' })).toEqual({
      pipeline: 'a/b/1',
    });
  });

  it('keep what was being written, for that person and until it is sent', () => {
    const form = { ...EMPTY_DRAFT, type: 'false-positive', reason: 'Half a rea' } as const;
    saveDraft('ana@example.com', 'finding', form);
    expect(savedDraft('ana@example.com', 'finding')).toEqual(form);
    expect(savedDraft('luis@example.com', 'finding')).toBeUndefined();
    dropDraft('ana@example.com', 'finding');
    expect(savedDraft('ana@example.com', 'finding')).toBeUndefined();
    saveDraft('ana@example.com', 'finding', form);
    sessionStorage.setItem('other', '1');
    dropDrafts();
    expect(Object.keys(sessionStorage)).toEqual(['other']);
    sessionStorage.setItem('sg-draft ana@example.com finding', '{broken');
    expect(savedDraft('ana@example.com', 'finding')).toBeUndefined();
  });
});

describe('public demo', () => {
  it('answers from the sample, and only what the pages read', async () => {
    const { answer: demo } = await import('../src/demo.js');
    expect(await demo('/api/auth/me')).toMatchObject({ status: 200, body: { data: 'sample' } });
    expect(await demo('/api/repositories')).toMatchObject({ status: 200 });
    expect((await demo('/api/repository?id=nope')).status).toBe(404);
    expect((await demo('/api/admin')).status).toBe(404);
  });

  it('runs the real rules in memory, as each person', async () => {
    const { answer: demo, become: be } = await import('../src/demo.js');
    interface Item {
      id: string;
      phase: string;
      version: number;
      actions: string[];
    }
    const get = async (path: string) => (await demo(path)).body as Item & { items: Item[] };
    const post = (path: string, body: unknown) =>
      demo(path, { method: 'POST', body: JSON.stringify(body) });
    const error = (code: string) => ({ body: { error: code } });

    expect(await demo('/api/auth/me')).toMatchObject({ body: { roles: ['SecurityApprover'] } });
    const { items } = await get('/api/requests');
    const pending = items.find((r) => r.phase === 'pending-security');
    if (pending === undefined) throw new Error('no pending request in the sample');
    const { id, version } = pending;
    const approve = { id, action: 'approve', comment: 'The plan is realistic.' };

    be('Developer');
    expect(await demo('/api/audit')).toMatchObject({ status: 403, ...error('forbidden') });
    expect(await post('/api/request/decision', { ...approve, version })).toMatchObject({
      status: 403,
      ...error('forbidden'),
    });
    be('SecurityApprover');
    expect(await post('/api/request/decision', { ...approve, version: 9 })).toMatchObject({
      status: 409,
      ...error('changed-meanwhile'),
    });
    expect(await post('/api/request/decision', { ...approve, version })).toMatchObject({
      status: 200,
      body: { state: 'pending-risk' },
    });
    be('RiskOwner');
    expect((await get(`/api/request?id=${id}`)).actions).toContain('approve');
    // Nobody in the demo has this role: the person stays the same.
    be('Admin');
    expect(await demo('/api/auth/me')).toMatchObject({ body: { roles: ['RiskOwner'] } });
    expect((await demo('/api/requests', { method: 'DELETE' })).status).toBe(404);
  });
});
