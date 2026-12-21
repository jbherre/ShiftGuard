// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_FILTERS } from '@shiftguard/design';
import {
  findingId,
  namesOf,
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
  signOut,
} from '../src/api.js';
import { filterSearch, pipelineSearch, rootSearch, toFilters, toSearch } from '../src/search.js';
import type { FindingsPage, Overview } from '@shiftguard/api/types';

const FINGERPRINT = 'a'.repeat(32);

describe('address', () => {
  it('drops what it does not know instead of breaking the page', () => {
    expect(filterSearch.parse({ status: 'nope', group: 1, q: 'x'.repeat(500) })).toEqual({});
    expect(rootSearch.parse({ login: 'ok', finding: 'a~b' })).toEqual({ finding: 'a~b' });
    expect(pipelineSearch.parse({})).toEqual({ id: '' });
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
      pipeline: undefined,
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
  } as unknown as Overview['lanes'][number];

  it('names a pipeline, also when the report did not carry its name', () => {
    expect(pipelineName(named)).toBe('payments');
    expect(pipelineName({ pipeline: 'acme/Shop/7' })).toBe('Shop #7');
  });

  it('knows a gate closed without findings means a failed scanner', () => {
    expect(toLane(lane).scannerFailed).toBe(true);
    expect(toLane({ ...lane, blocking: 2 }).scannerFailed).toBe(false);
  });

  it('reads pages of findings or of groups', () => {
    const item = { pipeline: 'acme/Shop/7', fingerprint: FINGERPRINT };
    const names = namesOf([named]);
    const flat = [{ items: [item] }] as unknown as FindingsPage[];
    const grouped = [{ groups: [{ fix: {}, items: [item] }] }] as unknown as FindingsPage[];
    expect(toViews(flat, names)[0]).toMatchObject({
      id: `acme/Shop/7~${FINGERPRINT}`,
      pipeline: 'payments',
    });
    expect(toViews(grouped, names)).toEqual([]);
    expect(toGroups(grouped, new Map())[0]?.items[0]?.pipeline).toBe('acme/Shop/7');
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
    client.setQueryData(meQuery.queryKey, { email: 'a', roles: [], csrf: 'c', expiresAt: 1 });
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
    const me = { email: 'a', roles: [], csrf: 'token-1', expiresAt: 1 };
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
});
