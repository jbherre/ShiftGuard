import { describe, expect, it, vi } from 'vitest';
import { repositoryHash, requestPath, revocationPath } from '@shiftguard/core/governance';
import { openRegistry } from '../src/governance/azure-devops.js';
import { isCloneOf, organizationOf, registryLocation } from '../src/governance/location.js';
import { readPublished } from '../src/governance/published.js';
import type { Fetch } from '../src/pr/ado-client.js';

const PROJECT = '99999999-9999-4999-8999-999999999999';
const SECURITY = '11111111-1111-4111-8111-aaaaaaaaaaaa';
const RISK = '22222222-2222-4222-8222-bbbbbbbbbbbb';
const BASE = `https://dev.azure.com/contoso/${PROJECT}/_apis/git/repositories/shiftguard-config`;
const location = { collectionUri: 'https://dev.azure.com/contoso/', projectId: PROJECT };
const HEAD = 'f'.repeat(40);
const print = 'a'.repeat(32);
const ID = 'EXC-2026-0042';

const REPOSITORY = 'contoso/Store/web';
const request = (id = ID, fingerprint = print) => ({
  ...{ schemaVersion: 1, id, createdAt: '2026-12-20T10:00:00Z' },
  target: {
    ...{ repository: REPOSITORY, pipeline: 'contoso/Store/1', fingerprint },
    ...{ tool: 'trivy', ruleId: 'CVE-1', title: 'A problem', severity: 'high' },
  },
  draft: {
    ...{ type: 'false-positive', reason: 'The function is never called.' },
    ...{ evidence: 'Checked by hand in every call.', expires: '2027-01-10' },
  },
});
const pathOf = (id = ID, fingerprint = print, of = REPOSITORY) =>
  requestPath({ folder: 'two-approvals', id, repository: repositoryHash(of), fingerprint });

interface History {
  commit: string;
  date: string;
  pull?: number;
}
/** The part of Azure DevOps the task reads, with one approved request. */
function server() {
  const files = new Map<string, unknown>([
    [
      '/shiftguard.json',
      {
        ...{ schemaVersion: 1, governance: 'azure-devops', failOnSeverity: 'high' },
        approvers: { security: { id: SECURITY, name: 'S' }, risk: { id: RISK, name: 'R' } },
      },
    ],
    [pathOf(), request()],
  ]);
  const history = new Map<string, History[]>([
    [pathOf(), [{ commit: '1'.repeat(40), date: '2026-12-21T10:00:00Z', pull: 7 }]],
  ]);
  const pullOf = (commit: string, id = ID) => ({
    ...{ status: 'completed', targetRefName: 'refs/heads/main', createdBy: { id: 'dev' } },
    sourceRefName: `refs/heads/exceptions/${id}`,
    lastMergeCommit: { commitId: commit } as { commitId: string } | undefined,
    completionOptions: {} as { bypassPolicy?: boolean },
    reviewers: [
      { id: SECURITY, vote: 10, isContainer: true },
      { id: 'sec', displayName: 'Sec', vote: 10, votedFor: [{ id: SECURITY }] },
      { id: 'risk', displayName: 'Risk', vote: 10, votedFor: [{ id: RISK }] },
    ],
  });
  const pulls = new Map([[7, pullOf('1'.repeat(40))]]);
  const status = new Map<string, number>();
  /** What else each commit changes, besides the file whose history has it. */
  const extra: { path: string; isFolder?: boolean }[] = [{ path: '/requests', isFolder: true }];
  let main: string | undefined = HEAD;

  const answer = (url: URL, body: string): unknown => {
    const path = url.pathname.slice(new URL(BASE).pathname.length);
    if (path === '/refs') {
      return { value: main === undefined ? [] : [{ name: 'refs/heads/main', objectId: main }] };
    }
    if (path === '/items' && url.searchParams.has('scopePath')) {
      return {
        value: [{ path: '/', isFolder: true }, ...[...files.keys()].map((p) => ({ path: p }))],
      };
    }
    if (path === '/items') {
      expect(url.searchParams.get('versionDescriptor.version')).toBe(HEAD);
      return { content: JSON.stringify(files.get(url.searchParams.get('path') ?? '')) };
    }
    if (path === '/commits') {
      const found = history.get(url.searchParams.get('searchCriteria.itemPath') ?? '') ?? [];
      return { value: found.map((h) => ({ commitId: h.commit, committer: { date: h.date } })) };
    }
    if (path.endsWith('/changes')) {
      const own = [...history].filter(([, h]) => h.some((c) => path.includes(c.commit)));
      return { changes: [...own.map(([p]) => ({ path: p })), ...extra].map((item) => ({ item })) };
    }
    if (path === '/pullrequestquery') {
      const { queries } = JSON.parse(body) as { queries: { items: string[] }[] };
      const commit = queries[0]?.items[0] ?? '';
      const pull = [...history.values()].flat().find((h) => h.commit === commit)?.pull;
      return { results: [pull === undefined ? {} : { [commit]: [{ pullRequestId: pull }] }] };
    }
    return pulls.get(Number(path.split('/')[2]));
  };
  const fetchFn = vi.fn<Fetch>((url, init) => {
    const target = new URL(url);
    expect(url.startsWith(BASE)).toBe(true);
    expect(init.redirect).toBe('error');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer token');
    const code = [...status].find(([part]) => url.includes(part))?.[1] ?? 200;
    const body = typeof init.body === 'string' ? init.body : '';
    return Promise.resolve(new Response(JSON.stringify(answer(target, body)), { status: code }));
  });
  const wait = vi.fn(() => Promise.resolve());
  const open = async (prints = [print]) =>
    (await openRegistry(location, 'token', fetchFn, wait)).exceptionsFor(
      new Set(prints),
      REPOSITORY,
    );
  return {
    ...{ files, history, extra, pulls, pullOf, status, fetchFn, wait, open },
    noMain: () => {
      main = undefined;
    },
  };
}

describe('registry in Azure DevOps', () => {
  it('says who approved each request, from the votes of its pull request', async () => {
    const s = server();
    const { registered, problems } = await s.open();
    expect(problems).toEqual([]);
    expect(registered).toMatchObject([
      {
        ...{ requester: 'dev', renewals: 0, approvedAt: '2026-12-21T10:00:00Z', file: { id: ID } },
        approvers: [
          { by: 'sec', stages: ['security'] },
          { by: 'risk', stages: ['risk'] },
        ],
      },
    ]);
  });

  it('opens only the requests over what was found', async () => {
    const s = server();
    expect(await s.open(['b'.repeat(32)])).toEqual({ registered: [], problems: [] });
    // The same finding in many other repositories does not use up the limit of this one.
    for (let i = 0; i < 301; i += 1) s.files.set(pathOf(`EXC-2026-1${String(i)}0`, print, 'x'), {});
    expect(s.fetchFn.mock.calls.some(([url]) => url.includes('/commits'))).toBe(false);
    const { registered, problems } = await s.open();
    expect([registered.length, problems]).toEqual([1, []]);
  });

  it('does not count renewals when an earlier request cannot be read', async () => {
    const s = server();
    s.files.set(pathOf('EXC-2026-0001'), { hello: 1 });
    s.files.set(revocationPath('EXC-2026-0001'), {});
    const { registered } = await s.open();
    expect(registered.map((r) => [r.file.id, r.renewals])).toEqual([[ID, undefined]]);
  });

  it('opens the newest ones when there are too many', async () => {
    const s = server();
    for (let i = 0; i < 300; i += 1) s.files.set(pathOf(`EXC-2025-${String(1000 + i)}`), {});
    const { registered, problems } = await s.open();
    expect(problems[0]).toMatch(/more than 300/);
    expect(registered.map((r) => [r.file.id, r.renewals])).toEqual([[ID, undefined]]);
  });

  it('asks again when Azure DevOps is busy or does not answer', async () => {
    const s = server();
    s.fetchFn.mockResolvedValueOnce(new Response('', { status: 503 }));
    s.fetchFn.mockRejectedValueOnce(new Error('timeout'));
    expect((await s.open()).registered).toHaveLength(1);
    expect(s.wait).toHaveBeenCalledTimes(2);
  });

  it('counts the earlier ones by the date of the server, revoked included', async () => {
    const s = server();
    const older = 'EXC-2026-0099';
    s.files.set(pathOf(older), request(older));
    s.files.set(revocationPath(older), {});
    s.history.set(pathOf(older), [
      { commit: '2'.repeat(40), date: '2026-10-01T10:00:00Z', pull: 8 },
    ]);
    s.pulls.set(8, s.pullOf('2'.repeat(40), older));
    const { registered } = await s.open();
    expect(registered.map((r) => [r.file.id, r.renewals])).toEqual([[ID, 1]]);
  });

  type Server = ReturnType<typeof server>;
  const edit = (s: Server, patch: object) => {
    const pull = s.pulls.get(7);
    if (pull !== undefined) Object.assign(pull, patch);
  };
  it.each<[string, (s: Server) => void, RegExp]>([
    [
      'pushed to main directly',
      (s) => s.history.set(pathOf(), [{ commit: '1'.repeat(40), date: '2026-12-21T10:00:00Z' }]),
      /did not arrive through .* squash/,
    ],
    ['without history', (s) => s.history.set(pathOf(), []), /changed after being approved/],
    [
      'changed later',
      (s) =>
        s.history
          .get(pathOf())
          ?.push({ commit: '3'.repeat(40), date: '2026-12-20T10:00:00Z', pull: 7 }),
      /changed after being approved/,
    ],
    [
      'completed without the policies',
      (s) => {
        edit(s, { completionOptions: { bypassPolicy: true } });
      },
      /without meeting the branch policies/,
    ],
    [
      'that came with another one',
      (s) => s.extra.push({ path: pathOf('EXC-2026-0043') }),
      /changed other files too/,
    ],
    [
      'of the pull request of another one',
      (s) => {
        edit(s, { sourceRefName: 'refs/heads/exceptions/EXC-2026-0001' });
      },
      /pull request of something else/,
    ],
    [
      'of a pull request still open',
      (s) => {
        edit(s, { status: 'active' });
      },
      /did not arrive/,
    ],
    [
      'merged into another branch',
      (s) => {
        edit(s, { targetRefName: 'refs/heads/x' });
      },
      /did not arrive/,
    ],
    [
      'of another commit',
      (s) => {
        edit(s, { lastMergeCommit: undefined });
      },
      /did not arrive/,
    ],
    [
      'under another name',
      (s) => s.files.set(pathOf(), request('EXC-2026-0001')),
      /name does not match/,
    ],
    ['with something else inside', (s) => s.files.set(pathOf(), { hello: 1 }), /not valid/],
    ['that cannot be read', (s) => s.status.set('/pullRequests/', 500), /HTTP 500/],
    [
      'with an unexpected answer',
      (s) => {
        s.pulls.delete(7);
        s.pulls.set(7, {} as never);
      },
      /unexpected answer/,
    ],
  ])('does not trust a file %s', async (_name, change, reason) => {
    const s = server();
    change(s);
    const { registered, problems } = await s.open();
    expect(registered).toEqual([]);
    expect(problems[0]).toMatch(new RegExp(`^${ID} is not applied: `));
    expect(problems[0]).toMatch(reason);
  });

  it('does not even open the registry without a configuration it understands', async () => {
    const missing = server();
    missing.status.set('/refs', 404);
    await expect(missing.open()).rejects.toThrow(/HTTP 404 .*uses/);
    const empty = server();
    empty.noMain();
    await expect(empty.open()).rejects.toThrow(/no main branch/);
    const bad = server();
    bad.files.set('/shiftguard.json', { schemaVersion: 1 });
    await expect(bad.open()).rejects.toThrow(/shiftguard\.json: governance/);
  });
});

describe('where the pipeline runs', () => {
  it('reads the organization from both kinds of address', () => {
    expect(organizationOf('https://dev.azure.com/contoso/')).toBe('contoso');
    expect(organizationOf('https://contoso.visualstudio.com/')).toBe('contoso');
    for (const bad of [undefined, 'x', 'http://dev.azure.com/contoso/', 'https://dev.azure.com/']) {
      expect(organizationOf(bad)).toBeUndefined();
    }
  });

  it('knows whether the code is of the repository that the variables name', () => {
    const git = (url: string) =>
      `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*\n[branch "main"]\n`;
    const ado = 'https://contoso@dev.azure.com/contoso/My%20Store/_git/web';
    expect(isCloneOf(git('https://dev.azure.com/contoso/my%20store/_git/web'), ado)).toBe(true);
    expect(isCloneOf(git('https://github.com/a/b.git'), 'https://github.com/a/b')).toBe(true);
    expect(isCloneOf(git('https://dev.azure.com/contoso/My%20Store/_git/api'), ado)).toBe(false);
    for (const [config, uri] of [
      [undefined, ado],
      ['[remote "other"]\n\turl = https://github.com/a/b\n', 'https://github.com/a/b'],
      [git('git@github.com:a/b.git'), 'git@github.com:a/b.git'],
      [git(ado), undefined],
    ]) {
      expect(isCloneOf(config, uri)).toBe(false);
    }
  });

  it('refuses variables it does not understand', () => {
    const values: Record<string, string> = {
      'System.CollectionUri': 'https://dev.azure.com/contoso',
      'System.TeamProjectId': PROJECT,
    };
    expect(registryLocation((n) => values[n])).toEqual(location);
    expect(() => registryLocation(() => undefined)).toThrow(/malformed/);
  });
});

describe('exceptions published by AWS', () => {
  const published = {
    ...request(),
    ...{ requester: 'p1', renewals: 1 },
    approvals: [{ stage: 'security', by: 'p2', at: '2026-12-21T10:00:00Z' }],
  };
  const folder = (files: Record<string, string>) => ({
    list: () => Promise.resolve(Object.keys(files)),
    read: (name: string) => Promise.resolve(files[name]),
  });

  it('reads who approved each one', async () => {
    const files = folder({ [`${ID}.json`]: JSON.stringify(published) });
    const { registered, problems } = await readPublished(files, new Set([print]));
    expect(problems).toEqual([]);
    expect(registered).toMatchObject([
      {
        requester: 'p1',
        renewals: 1,
        approvedAt: '2026-12-21T10:00:00Z',
        approvers: [{ by: 'p2', stages: ['security'] }],
      },
    ]);
    expect((await readPublished(files, new Set())).registered).toEqual([]);
    const revoked = folder({
      [`${ID}.json`]: JSON.stringify({ schemaVersion: 1, id: ID, revoked: true }),
    });
    expect(await readPublished(revoked, new Set([print]))).toEqual({
      registered: [],
      problems: [],
    });
  });

  it('says which file it does not accept', async () => {
    const { registered, problems } = await readPublished(
      folder({ 'a.json': '{', 'b.json': '{}', 'c.json': JSON.stringify(published) }),
      new Set([print]),
    );
    expect(registered).toEqual([]);
    expect(problems.join('\n')).toMatch(/c\.json.*name does not.*\nb\.json.*not valid\na\.json/);
  });

  it('stops at a limit', async () => {
    const many = Object.fromEntries(
      Array.from({ length: 2001 }, (_, i) => [`${String(i)}.json`, '{}']),
    );
    const { problems } = await readPublished(folder(many), new Set());
    expect(problems[0]).toMatch(/more than 2000/);
  });
});
