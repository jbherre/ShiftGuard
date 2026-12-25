import { describe, expect, it, vi } from 'vitest';
import { AdoError, BranchMoved, pool } from '../src/ports.js';
import { restBackend, trustedBase } from '../src/rest.js';

type Answer = ((url: URL) => unknown) | object;
/** Answers by "METHOD path" (without the organization and the project). */
function backend(answers: Record<string, Answer>, baseUrl = 'https://dev.azure.com/contoso/') {
  const fetchFn = vi.fn((url: URL | RequestInfo, init?: RequestInit) => {
    const { pathname } = url as URL;
    const path = pathname.replace('/contoso/', '').replace('p1/_apis/git/repositories/', '');
    const key = `${init?.method ?? 'GET'} ${path}`;
    const found = answers[key];
    if (found instanceof Response) return Promise.resolve(found.clone());
    if (found === undefined) return Promise.resolve(new Response('secret body', { status: 404 }));
    return Promise.resolve(
      Response.json(
        typeof found === 'function' ? (found as (url: URL) => unknown)(url as URL) : found,
      ),
    );
  });
  const b = restBackend({
    ...{ baseUrl, organization: 'contoso', project: { id: 'p1', name: 'My Store' } },
    token: () => Promise.resolve('t0k'),
    runs: () => Promise.resolve({ runs: [], errors: [] }),
    fetchFn,
  });
  const sent = (key: string): unknown => {
    const call = fetchFn.mock.calls.find(([url, init]) =>
      `${init?.method ?? 'GET'} ${(url as URL).pathname}`.endsWith(key),
    );
    const body = call?.[1]?.body;
    return typeof body === 'string' ? JSON.parse(body) : undefined;
  };
  return { b, fetchFn, sent };
}
const REPO = { 'GET shiftguard-config': { id: 'r1' } };
const ME = {
  'GET _apis/connectionData': { authenticatedUser: { id: 'u1', providerDisplayName: 'Laura' } },
};
const PULL = {
  ...{ pullRequestId: 7, status: 'active', title: 'x', creationDate: '2026-12-24T10:00:00Z' },
  createdBy: { id: 'u1', displayName: 'Laura' },
  sourceRefName: 'refs/heads/exceptions/EXC-2026-0001',
  lastMergeSourceCommit: { commitId: 'c1' },
  reviewers: [
    { id: 'team', displayName: 'Security', vote: 10, isContainer: true },
    { id: 'u2', displayName: 'Marco', vote: 10, votedFor: [{ id: 'team' }] },
  ],
};

describe('where the token goes', () => {
  it('only to Azure DevOps Services over https', () => {
    expect(trustedBase('https://contoso.visualstudio.com').href).toMatch(/\/$/);
    expect(() => trustedBase('http://dev.azure.com/contoso')).toThrow();
    expect(() => trustedBase('https://dev.azure.com.evil.example/')).toThrow();
  });

  it('goes in a header, without following redirects', async () => {
    const { b, fetchFn } = backend(REPO);
    expect(await b.repository()).toBe('r1');
    expect(await b.repository()).toBe('r1');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect((url as URL).href).not.toContain('t0k');
    expect(init).toMatchObject({ redirect: 'error', headers: { Authorization: 'Bearer t0k' } });
  });

  it('does not leave the organization, whatever an id says', async () => {
    const { b, fetchFn } = backend({ 'GET shiftguard-config': { id: '../../../../other' } });
    await b.repository();
    await b.branches().catch(() => undefined);
    for (const [url] of fetchFn.mock.calls) expect((url as URL).pathname).toMatch(/^\/contoso\//);
  });
});

describe('reading', () => {
  it('tells a missing repository from an error, and never shows the answer', async () => {
    expect(await backend({}).b.repository()).toBeUndefined();
    const denied = backend({ 'GET shiftguard-config': new Response('secret', { status: 403 }) }).b;
    await expect(denied.repository()).rejects.toThrow('Reading the repository: HTTP 403');
    await expect(backend({}).b.branches()).rejects.toBeInstanceOf(AdoError);
    const odd = backend({ ...REPO, 'GET r1/refs': { value: 'no' } }).b;
    await expect(odd.branches()).rejects.toThrow('unexpected');
  });

  it('reads pull requests page by page, counting only the votes of people', async () => {
    const { b, fetchFn } = backend({
      ...REPO,
      'GET r1/pullrequests': (url: URL) => ({
        value: url.searchParams.get('$skip') === '0' ? Array(100).fill(PULL) : [PULL],
      }),
      'GET r1/pullrequests/7': {
        ...PULL,
        ...{ status: 'completed', closedDate: '2026-12-24T11:00:00Z' },
        completionOptions: { bypassPolicy: true },
      },
    });
    const pulls = await b.pulls();
    expect(pulls).toHaveLength(101);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(pulls[0]).toMatchObject({
      ...{ id: 7, status: 'active', commit: 'c1', bypassed: false },
      votes: [{ id: 'u2', name: 'Marco', vote: 10, votedFor: ['team'] }],
    });
    expect(await b.pull(7)).toMatchObject({ status: 'completed', bypassed: true });
  });

  it('says what a branch changes, without the folders', async () => {
    const { b, fetchFn } = backend({
      ...REPO,
      'GET r1/diffs/commits': {
        changes: [
          { changeType: 'add', item: { path: '/requests', isFolder: true } },
          { changeType: 'add', item: { path: '/requests/a.json', gitObjectType: 'blob' } },
        ],
      },
    });
    expect(await b.changes('c2', 'c1')).toEqual([{ path: '/requests/a.json', type: 'add' }]);
    const { searchParams } = fetchFn.mock.calls.at(-1)?.[0] as URL;
    expect([searchParams.get('baseVersion'), searchParams.get('targetVersion')]).toEqual([
      ...['c1', 'c2'],
    ]);
  });

  it('reads files, branches, teams, people and policies', async () => {
    const { b } = backend({
      ...REPO,
      ...ME,
      'GET r1/refs': { value: [{ name: 'refs/heads/main', objectId: 'c1' }] },
      'GET r1/items': (url: URL) =>
        url.searchParams.has('path')
          ? { content: '{}' }
          : {
              value: [
                { path: '/', objectId: 'o0', isFolder: true },
                { path: '/a.json', objectId: 'o1' },
              ],
            },
      'GET _apis/projects/p1/teams': { value: [{ id: 't1', name: 'Security', url: 'x' }] },
      'GET _apis/projects/p1/teams/t1/members': { value: [{ identity: { id: 'u2' } }] },
      'GET p1/_apis/policy/configurations': {
        value: [
          { isEnabled: true, isBlocking: true, type: { id: 'x' }, settings: { a: 1 } },
          { isEnabled: true, isBlocking: true, isDeleted: true, type: { id: 'y' }, settings: {} },
        ],
      },
    });
    expect((await b.branches()).get('refs/heads/main')).toBe('c1');
    expect(await b.files('c1')).toMatchObject([{ path: '/a.json', objectId: 'o1' }]);
    expect(await b.read('/a.json', 'c1')).toBe('{}');
    expect(await b.teams()).toEqual([{ id: 't1', name: 'Security' }]);
    expect(await b.members('t1')).toEqual([{ id: 'u2', name: 'u2' }]);
    expect(await b.myTeams()).toEqual(['t1']);
    expect(await b.me()).toEqual({ id: 'u1', name: 'Laura' });
    expect(await b.policies()).toEqual([
      { type: 'x', isEnabled: true, isBlocking: true, settings: { a: 1, scope: [] } },
    ]);
    expect(await b.runs()).toEqual({ runs: [], errors: [] });
    expect(b.pullUrl(7)).toBe(
      'https://dev.azure.com/contoso/My%20Store/_git/shiftguard-config/pullrequest/7',
    );
  });

  it('tells votes, pushes and comments apart in the threads', async () => {
    const by = { id: 'u2', displayName: 'Marco' };
    const system = (type: string, more: Record<string, string>, minute: number, patch = {}) => ({
      publishedDate: `2026-12-24T10:0${String(minute)}:00Z`,
      properties: Object.fromEntries(
        Object.entries({ CodeReviewThreadType: type, ...more }).map(([k, $value]) => [
          k,
          { $value },
        ]),
      ),
      identities: { '1': by },
      comments: [
        { author: by, publishedDate: '2026-12-24T10:00:00Z', commentType: 'system', ...patch },
      ],
    });
    const comment = (minute: number, patch = {}) => ({
      publishedDate: '2026-12-24T09:00:00Z',
      comments: [
        {
          author: by,
          content: 'Hi',
          publishedDate: `2026-12-24T10:0${String(minute)}:00Z`,
          ...patch,
        },
      ],
    });
    const { b } = backend({
      ...REPO,
      'GET r1/pullrequests/7/threads': {
        value: [
          system('VoteUpdate', { CodeReviewVoteResult: '-5', CodeReviewVotedByIdentity: '1' }, 4),
          system('RefUpdate', { CodeReviewRefUpdatedByIdentity: '1' }, 5),
          system('RefUpdate', {}, 5, { commentType: 'text' }),
          system('VoteUpdate', { CodeReviewVoteResult: '10' }, 5, { commentType: 'text' }),
          system('VoteUpdate', {}, 5),
          system('PolicyStatusUpdate', {}, 6),
          { ...comment(1), isDeleted: true },
          comment(2, { commentType: 'system' }),
          comment(3),
        ],
      },
    });
    const who = { id: 'u2', name: 'Marco' };
    expect(await b.notes(7)).toEqual([
      { kind: 'comment', at: '2026-12-24T10:03:00Z', by: who, text: 'Hi' },
      { kind: 'vote', at: '2026-12-24T10:04:00Z', by: who, vote: -5 },
      { kind: 'push', at: '2026-12-24T10:05:00Z', by: who },
    ]);
  });
});

describe('writing', () => {
  const change = {
    ...{ branch: 'refs/heads/exceptions/EXC-2026-0001', base: 'c1', message: 'm' },
    changes: [
      { type: 'add' as const, path: '/a.json', content: '{}' },
      { type: 'delete' as const, path: '/b.json' },
    ],
  };

  it('creates the branch and the file in one push', async () => {
    const { b, sent } = backend({ ...REPO, 'POST r1/pushes': {} });
    await b.push(change);
    expect(sent('POST /contoso/p1/_apis/git/repositories/r1/pushes')).toEqual({
      refUpdates: [{ name: change.branch, oldObjectId: 'c1' }],
      commits: [
        {
          comment: 'm',
          changes: [
            {
              changeType: 'add',
              item: { path: '/a.json' },
              newContent: { content: '{}', contentType: 'rawtext' },
            },
            { changeType: 'delete', item: { path: '/b.json' } },
          ],
        },
      ],
    });
    await b.push({ ...change, base: undefined });
  });

  it('knows that someone was faster by looking at the branch', async () => {
    const refs = (objectId: string) => ({ value: [{ name: change.branch, objectId }] });
    const fail = (status: number, now: string) =>
      backend({
        ...REPO,
        'POST r1/pushes': new Response('', { status }),
        'GET r1/refs': refs(now),
      }).b.push(change);
    await expect(fail(409, 'c2')).rejects.toBeInstanceOf(BranchMoved);
    await expect(fail(409, 'c1')).rejects.toBeInstanceOf(AdoError);
    await expect(fail(403, 'c2')).rejects.toBeInstanceOf(AdoError);
  });

  it('opens a pull request that completes itself with one commit', async () => {
    const answers = { ...REPO, ...ME, 'POST r1/pullrequests': { pullRequestId: 7 } };
    const { b, sent } = backend({ ...answers, 'PATCH r1/pullrequests/7': {} });
    const pull = { branch: change.branch, title: 't', description: 'd' };
    expect(await b.openPull(pull)).toBe(7);
    expect(sent('PATCH /contoso/p1/_apis/git/repositories/r1/pullrequests/7')).toEqual({
      autoCompleteSetBy: { id: 'u1' },
      completionOptions: { mergeStrategy: 'squash', deleteSourceBranch: true },
    });
    // The request exists even when that fails.
    expect(await backend(answers).b.openPull(pull)).toBe(7);
  });

  it('votes as the person, comments, abandons and adds policies', async () => {
    const { b, sent } = backend({
      ...REPO,
      ...ME,
      'PUT r1/pullrequests/7/reviewers/u1': {},
      'POST r1/pullrequests/7/threads': {},
      'PATCH r1/pullrequests/7': {},
      'POST p1/_apis/policy/configurations': {},
    });
    await b.vote(7, 10);
    await b.comment(7, 'Hi');
    await b.abandon(7);
    await b.createPolicy({ type: 'x', isEnabled: true, isBlocking: true, settings: { scope: [] } });
    expect(sent('/reviewers/u1')).toEqual({ id: 'u1', vote: 10 });
    expect(sent('/threads')).toMatchObject({ comments: [{ content: 'Hi' }] });
    expect(sent('/pullrequests/7')).toEqual({ status: 'abandoned' });
    expect(sent('/policy/configurations')).toMatchObject({ type: { id: 'x' } });
  });
});

it('never has more than six requests at once', async () => {
  let now = 0;
  let most = 0;
  const out = await pool([...Array(20).keys()], async (n) => {
    most = Math.max(most, (now += 1));
    await Promise.resolve();
    now -= 1;
    return n * 2;
  });
  expect(most).toBeLessThanOrEqual(6);
  expect(out[19]).toBe(38);
});
