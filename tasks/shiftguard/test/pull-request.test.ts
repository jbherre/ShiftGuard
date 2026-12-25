import { describe, expect, it, vi, type Mock } from 'vitest';
import type { ScanReport } from '@shiftguard/core';
import { AdoApiError, AdoPullRequestApi, type Fetch } from '../src/pr/ado-client.js';
import { pullRequestContext, type PullRequestContext } from '../src/pr/context.js';
import {
  THREAD_MARKER,
  commentFor,
  contextSection,
  decoratePullRequest,
  findOwnThread,
  statusFor,
  threadStatusFor,
  type PullRequestApi,
  type Thread,
} from '../src/pr/decorate.js';

const PROJECT = '11111111-2222-3333-4444-555555555555';
const REPO = '66666666-7777-8888-9999-aaaaaaaaaaaa';
const SELF = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';

const VARS: Record<string, string> = {
  'Build.Reason': 'PullRequest',
  'Build.Repository.Provider': 'TfsGit',
  'System.PullRequest.PullRequestId': '42',
  'System.CollectionUri': 'https://dev.azure.com/contoso',
  'System.TeamProjectId': PROJECT,
  'Build.Repository.ID': REPO,
  'Build.BuildId': '901',
};
const vars =
  (overrides: Record<string, string | undefined> = {}) =>
  (name: string): string | undefined =>
    name in overrides ? overrides[name] : VARS[name];

function report(overrides: Partial<ScanReport> = {}): ScanReport {
  return {
    schemaVersion: 1,
    generatedAt: '2026-12-21T00:00:00.000Z',
    gate: { status: 'failed', threshold: 'high', blocking: 3 },
    policy: {
      tools: ['trivy'],
      toolSelection: 'auto',
      failOnSeverity: 'high',
      exclude: [],
      sources: { tools: 'default', failOnSeverity: 'default' },
      configFile: 'shiftguard.yml',
    },
    summary: {
      total: 5,
      active: 5,
      suppressed: 0,
      blocking: 3,
      excluded: 0,
      bySeverity: { critical: 1, high: 2, medium: 2, low: 0, info: 0 },
      byTool: {},
    },
    tools: [{ name: 'trivy', status: 'succeeded', durationMs: 1, findings: 5 }],
    findings: [],
    exceptions: [],
    warnings: [],
    ...overrides,
  };
}

describe('pullRequestContext', () => {
  it('builds the target from predefined variables', () => {
    const result = pullRequestContext('comment-and-status', vars());
    expect(result).toEqual({
      kind: 'ready',
      mode: 'comment-and-status',
      context: {
        collectionUri: 'https://dev.azure.com/contoso/',
        projectId: PROJECT,
        repositoryId: REPO,
        pullRequestId: 42,
        buildUrl: `https://dev.azure.com/contoso/${PROJECT}/_build/results?buildId=901&view=jcbherre.shiftguard.shiftguard-build-tab`,
      },
    });
  });

  it.each([
    ['off', {}, /disabled/],
    ['status', { 'Build.Reason': 'IndividualCI' }, /not a pull request/],
    ['status', { 'Build.Repository.Provider': 'GitHub' }, /GitHub \(only Azure Repos/],
    ['status', { 'System.CollectionUri': 'http://dev.azure.com/contoso/' }, /malformed/],
    ['status', { 'System.CollectionUri': 'not a url' }, /not a URL/],
    ['status', { 'System.PullRequest.PullRequestId': '4.2' }, /malformed/],
    ['status', { 'Build.Repository.ID': '../../other' }, /malformed/],
    ['status', { 'Build.BuildId': undefined }, /malformed/],
  ] as const)('skips when mode=%s and %o', (mode, overrides, reason) => {
    const result = pullRequestContext(mode, vars(overrides));
    expect(result.kind).toBe('skip');
    expect(result.kind === 'skip' ? result.reason : '').toMatch(reason);
  });
});

describe('status and comment', () => {
  it('maps the gate to a status', () => {
    expect(statusFor(report(), 0, 'u')).toMatchObject({
      state: 'failed',
      description: '3 blocking finding(s) at or above high',
      context: { genre: 'shiftguard', name: 'gate' },
    });
    expect(
      statusFor(
        report({ gate: { status: 'passed-with-issues', threshold: 'high', blocking: 0 } }),
        0,
        'u',
      ),
    ).toMatchObject({ state: 'succeeded', description: 'Passed with 5 finding(s) below high' });
    expect(
      statusFor(report({ gate: { status: 'passed', threshold: 'high', blocking: 0 } }), 0, 'u'),
    ).toMatchObject({
      state: 'succeeded',
      description: 'No findings',
    });
    expect(statusFor(report(), 1, 'u').state).toBe('error');
  });

  it('writes a marked, bounded comment with a link to the run', () => {
    const md = commentFor(report(), [], 'https://x/run');
    expect(md.startsWith(THREAD_MARKER)).toBe(true);
    expect(md).toContain('[Open the full report](https://x/run)');
    expect(md).not.toContain('Open the **ShiftGuard** tab');
    expect(commentFor(report(), ['trivy: boom'], 'u')).toContain('did not complete');

    const long = 'x'.repeat(200);
    const huge = report({
      findings: Array.from({ length: 2000 }, (_, i) => ({
        fingerprint: String(i).padStart(32, '0'),
        tool: 'trivy' as const,
        ruleId: `CVE-${String(i)}`,
        title: long,
        message: '',
        severity: 'high' as const,
        severitySource: 'tool-tag' as const,
        file: long,
      })),
    });
    expect(commentFor(huge, [], 'u').length).toBeLessThanOrEqual(60_000);
  });

  it('keeps the thread open only while something blocks', () => {
    expect(threadStatusFor(report(), 0)).toBe('active');
    expect(
      threadStatusFor(report({ gate: { status: 'passed', threshold: 'high', blocking: 0 } }), 0),
    ).toBe('closed');
    expect(
      threadStatusFor(report({ gate: { status: 'passed', threshold: 'high', blocking: 0 } }), 2),
    ).toBe('active');
  });

  it('finds only its own marked thread', () => {
    const threads: Thread[] = [
      {
        id: 1,
        comments: [{ id: 1, content: `${THREAD_MARKER} spoof`, author: { id: 'someone-else' } }],
      },
      {
        id: 2,
        isDeleted: true,
        comments: [{ id: 1, content: THREAD_MARKER, author: { id: SELF } }],
      },
      {
        id: 3,
        comments: [{ id: 1, content: THREAD_MARKER, author: { id: SELF }, isDeleted: true }],
      },
      { id: 4, comments: [] },
      { id: 5, comments: [{ id: 1, content: 'hello', author: { id: SELF } }] },
      {
        id: 6,
        comments: [{ id: 7, content: `${THREAD_MARKER}\nold`, author: { id: SELF.toUpperCase() } }],
      },
    ];
    expect(findOwnThread(threads, SELF)).toMatchObject({ thread: { id: 6 }, comment: { id: 7 } });
    expect(findOwnThread(threads.slice(0, 5), SELF)).toBeUndefined();
  });
});

describe('decoratePullRequest', () => {
  const context = (pullRequestContext('status', vars()) as { context: PullRequestContext }).context;

  type FakeApi = { [K in keyof PullRequestApi]: Mock<PullRequestApi[K]> };

  function fakeApi(threads: Thread[] = []): FakeApi {
    return {
      selfId: vi.fn<PullRequestApi['selfId']>(() => Promise.resolve(SELF)),
      listThreads: vi.fn<PullRequestApi['listThreads']>(() => Promise.resolve(threads)),
      createThread: vi.fn<PullRequestApi['createThread']>(() => Promise.resolve()),
      updateComment: vi.fn<PullRequestApi['updateComment']>(() => Promise.resolve()),
      setThreadStatus: vi.fn<PullRequestApi['setThreadStatus']>(() => Promise.resolve()),
      latestIterationId: vi.fn<PullRequestApi['latestIterationId']>(() => Promise.resolve(3)),
      postStatus: vi.fn<PullRequestApi['postStatus']>(() => Promise.resolve()),
      changedFiles: vi.fn<PullRequestApi['changedFiles']>(() => Promise.resolve([])),
    };
  }

  it('posts the status on the latest iteration and creates the thread', async () => {
    const api = fakeApi();
    expect(await decoratePullRequest(api, 'comment-and-status', context, report(), [])).toEqual([]);
    expect(api.postStatus).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'failed', iterationId: 3 }),
    );
    expect(api.createThread).toHaveBeenCalledWith(expect.stringContaining(THREAD_MARKER), 'active');
  });

  it('updates its thread in place and resolves it once the gate passes', async () => {
    const api = fakeApi([
      {
        id: 9,
        status: 'active',
        comments: [{ id: 1, content: THREAD_MARKER, author: { id: SELF } }],
      },
    ]);
    api.latestIterationId.mockResolvedValue(undefined);
    const passed = report({ gate: { status: 'passed', threshold: 'high', blocking: 0 } });
    await decoratePullRequest(api, 'comment-and-status', context, passed, []);
    expect(api.postStatus.mock.calls[0]?.[0]).not.toHaveProperty('iterationId');
    expect(api.createThread).not.toHaveBeenCalled();
    expect(api.updateComment).toHaveBeenCalledWith(9, 1, expect.stringContaining('Passed'));
    expect(api.setThreadStatus).toHaveBeenCalledWith(9, 'closed');
  });

  it('does not touch an unchanged thread', async () => {
    const content = commentFor(report(), [], context.buildUrl);
    const api = fakeApi([
      { id: 9, status: 'active', comments: [{ id: 1, content, author: { id: SELF } }] },
    ]);
    await decoratePullRequest(api, 'comment-and-status', context, report(), []);
    expect(api.updateComment).not.toHaveBeenCalled();
    expect(api.setThreadStatus).not.toHaveBeenCalled();
  });

  it('status mode never comments; failures are returned, not thrown', async () => {
    const api = fakeApi();
    api.postStatus.mockRejectedValue(new AdoApiError(403, 'Posting the status'));
    api.listThreads.mockRejectedValue('network down');
    expect(await decoratePullRequest(api, 'status', context, report(), [])).toEqual([
      expect.stringMatching(
        /^status: Posting the status returned HTTP 403 \(the build service needs/,
      ),
    ]);
    expect(api.listThreads).not.toHaveBeenCalled();
    expect(await decoratePullRequest(api, 'comment-and-status', context, report(), [])).toEqual([
      expect.stringMatching(/^status:/),
      'comment: network down',
    ]);
  });
});

describe('AdoPullRequestApi', () => {
  const context = (pullRequestContext('status', vars()) as { context: PullRequestContext }).context;
  const base = `https://dev.azure.com/contoso/${PROJECT}/_apis/git/repositories/${REPO}/pullRequests/42`;

  function recorder(responses: Record<string, { status?: number; body?: unknown }>) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn: Fetch = (url, init) => {
      calls.push({ url, init });
      const key = `${init.method ?? 'GET'} ${url}`;
      const r = responses[key] ?? { status: 200, body: '' };
      const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
      return Promise.resolve(new Response(text, { status: r.status ?? 200 }));
    };
    return { calls, fetchFn };
  }

  it('calls the documented endpoints with the job token and no redirects', async () => {
    const { calls, fetchFn } = recorder({
      'GET https://dev.azure.com/contoso/_apis/connectionData': {
        body: { authenticatedUser: { id: SELF } },
      },
      [`GET ${base}/threads?api-version=7.1`]: { body: { value: [{ id: 1 }] } },
      [`GET ${base}/iterations?api-version=7.1`]: {
        body: { value: [{ id: 1 }, { id: 4 }, { id: 2 }] },
      },
    });
    const api = new AdoPullRequestApi(context, 'tok', fetchFn);
    expect(await api.selfId()).toBe(SELF);
    expect(await api.listThreads()).toEqual([{ id: 1 }]);
    expect(await api.latestIterationId()).toBe(4);
    await api.createThread('hi', 'active');
    await api.updateComment(1, 2, 'new');
    await api.setThreadStatus(1, 'closed');
    await api.postStatus(statusFor(report(), 0, 'u'));

    expect(calls.map((c) => `${c.init.method ?? ''} ${c.url}`)).toEqual([
      'GET https://dev.azure.com/contoso/_apis/connectionData',
      `GET ${base}/threads?api-version=7.1`,
      `GET ${base}/iterations?api-version=7.1`,
      `POST ${base}/threads?api-version=7.1`,
      `PATCH ${base}/threads/1/comments/2?api-version=7.1`,
      `PATCH ${base}/threads/1?api-version=7.1`,
      `POST ${base}/statuses?api-version=7.1`,
    ]);
    for (const { init } of calls) {
      expect(init.redirect).toBe('error');
      expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer tok');
    }
    expect(JSON.parse(calls[3]?.init.body as string)).toEqual({
      comments: [{ parentCommentId: 0, content: 'hi', commentType: 1 }],
      status: 'active',
    });
  });

  it('turns HTTP errors into messages without the response body', async () => {
    const { fetchFn } = recorder({
      [`GET ${base}/threads?api-version=7.1`]: { status: 500, body: 'secret detail' },
    });
    const api = new AdoPullRequestApi(context, 'tok', fetchFn);
    await expect(api.listThreads()).rejects.toThrow('Listing threads returned HTTP 500');
    await expect(api.listThreads()).rejects.not.toThrow(/secret/);
  });

  it('handles empty answers', async () => {
    const { fetchFn } = recorder({
      'GET https://dev.azure.com/contoso/_apis/connectionData': { body: {} },
      [`GET ${base}/iterations?api-version=7.1`]: { body: {} },
      [`GET ${base}/threads?api-version=7.1`]: { body: {} },
    });
    const api = new AdoPullRequestApi(context, 'tok', fetchFn);
    await expect(api.selfId()).rejects.toThrow(/no id/);
    expect(await api.latestIterationId()).toBeUndefined();
    expect(await api.listThreads()).toEqual([]);
  });
});

describe('pull request context section', () => {
  const comparison = {
    baseline: { buildId: 7, branch: 'main', generatedAt: 'x' },
    new: 4,
    newBlocking: 2,
    fixed: 3,
  };

  it('shows the comparison and the changes that need review', () => {
    const md = contextSection(report({ comparison }), [
      { kind: 'security-policy', level: 'review', paths: ['shiftguard.yml'] },
      {
        kind: 'pipeline',
        level: 'review',
        paths: ['a.yml', 'b.yml', 'c.yml', 'd.yml', 'e.yml', 'f`.yml', 'g.yml'],
      },
      { kind: 'dependencies', level: 'info', paths: ['package.json', 'package-lock.json'] },
    ]);
    expect(md).toContain('vs `main`:** 🆕 4 new (2 at or above `high`) · ✅ 3 fixed.');
    expect(md).toContain('**⚠️ Changes that need a security review**');
    expect(md).toContain('- ShiftGuard policy or exceptions: `shiftguard.yml`');
    expect(md).toContain('and 2 more');
    expect(md).toContain('ℹ️ Also changes dependency manifests (2).');
    expect(contextSection(report(), [])).toBe('');
  });

  it('says when the gate blocks only new findings', () => {
    const r = report({
      comparison,
      gate: { status: 'failed', threshold: 'high', blocking: 2, scope: 'new' },
    });
    expect(contextSection(r, [])).toContain('The gate blocks only new findings.');
    expect(statusFor(r, 0, 'u').description).toBe('2 new blocking finding(s) at or above high');
  });

  it('puts the section in the comment and reads all changes of the pull request', async () => {
    const context = (pullRequestContext('status', vars()) as { context: PullRequestContext })
      .context;
    const api = {
      selfId: vi.fn(() => Promise.resolve(SELF)),
      listThreads: vi.fn(() => Promise.resolve([])),
      createThread: vi.fn<PullRequestApi['createThread']>(() => Promise.resolve()),
      updateComment: vi.fn(() => Promise.resolve()),
      setThreadStatus: vi.fn(() => Promise.resolve()),
      latestIterationId: vi.fn(() => Promise.resolve(2)),
      postStatus: vi.fn(() => Promise.resolve()),
      changedFiles: vi.fn(() => Promise.resolve(['/azure-pipelines.yml'])),
    };
    await decoratePullRequest(api, 'comment-and-status', context, report(), []);
    expect(api.changedFiles).toHaveBeenCalledWith(2);
    expect(api.createThread.mock.calls[0]?.[0]).toContain(
      'Pipeline definitions: `azure-pipelines.yml`',
    );

    api.changedFiles.mockRejectedValue(new Error('boom'));
    expect(await decoratePullRequest(api, 'comment-and-status', context, report(), [])).toEqual([
      'changed files: boom',
    ]);
    expect(api.createThread).toHaveBeenCalledTimes(2);
  });

  it('pages through the changed files', async () => {
    const context = (pullRequestContext('status', vars()) as { context: PullRequestContext })
      .context;
    const urls: string[] = [];
    const page = (n: number) => ({
      changeEntries: Array.from({ length: n }, (_, i) => ({ item: { path: `/f${String(i)}` } })),
    });
    const fetchFn: Fetch = (url) => {
      urls.push(url);
      const body = url.includes('%24skip=0') ? page(1000) : page(3);
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    };
    const files = await new AdoPullRequestApi(context, 'tok', fetchFn).changedFiles(5);
    expect(files).toHaveLength(1003);
    expect(urls[0]).toContain(
      '/iterations/5/changes?%24compareTo=0&%24top=1000&%24skip=0&api-version=7.1',
    );
    expect(urls).toHaveLength(2);
  });
});

describe('in Spanish', () => {
  it('writes the comment and the status without English around the findings', () => {
    const failed = report({
      gate: { status: 'failed', threshold: 'high', blocking: 3, scope: 'new' },
    });
    const text = commentFor(
      failed,
      ['trivy: x'],
      'https://dev.azure.com/x',
      [
        {
          kind: 'pipeline',
          level: 'review',
          paths: Array.from({ length: 7 }, (_, i) => `p${String(i)}.yml`),
        },
        { kind: 'dependencies', level: 'info', paths: ['package.json'] },
      ],
      'es',
    );
    expect(text).toContain('❌ **No aprobado** · política `high` · bloquean: 3');
    expect(text).toContain('El escaneo no se completó');
    expect(text).toContain('Definiciones de pipelines');
    expect(text).toContain('y 2 más');
    expect(text).toContain('También cambia: manifiestos de dependencias (1).');
    expect(text).toContain('[Abrir el reporte completo]');
    expect(text).not.toMatch(/blocking|Severity|Tools|Exceptions:|Open the/);
    expect(statusFor(failed, 0, 'https://x', 'es').description).toBe(
      'Hallazgos nuevos que bloquean (high o más): 3',
    );
    expect(statusFor(failed, 1, 'https://x', 'es').description).toBe(
      'ShiftGuard no pudo completar el escaneo',
    );
  });
});
