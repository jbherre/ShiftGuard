import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi, type Mock } from 'vitest';
import type { Baseline } from '@shiftguard/core';
import { baselineSource, loadBaseline, type BaselineSource } from '../src/pr/baseline.js';
import type { Fetch } from '../src/pr/ado-client.js';
import { classifyChanges } from '../src/pr/material.js';
import { ConfigurationError, runShiftGuard, type RunDeps } from '../src/run.js';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const NOW = new Date('2026-12-21T00:00:00Z');
const PROJECT = '11111111-2222-3333-4444-555555555555';

function deps(
  loadBaseline?: RunDeps['loadBaseline'],
): RunDeps & { warn: Mock<(message: string) => void> } {
  return {
    paths: {
      sourceDir: '/repo',
      workDir: '/work',
      cacheDir: '/cache',
      assetsDir: '/rules',
      isolatedDir: '/iso',
    },
    readText: async (path) =>
      path === '/work/trivy.sarif' ? readFile(join(FIXTURES, 'trivy.sarif'), 'utf8') : undefined,
    install: (tool) => Promise.resolve({ name: tool, version: '0.77.0', path: `/bin/${tool}` }),
    exec: () => Promise.resolve(0),
    resolveInRepo: (p) => Promise.resolve(p),
    detectTools: () => Promise.resolve({ selected: [], skipped: [], evidence: {}, complete: true }),
    ...(loadBaseline === undefined ? {} : { loadBaseline }),
    now: () => NOW,
    log: vi.fn(),
    warn: vi.fn<(message: string) => void>(),
    group: (_t, fn) => fn(),
  };
}
const inputs = (gateOn: string) => ({
  tools: 'trivy',
  failOnSeverity: 'high',
  configFile: '',
  gateOn,
});

describe('runShiftGuard with a baseline', () => {
  it('without a baseline: no comparison, scope all', async () => {
    const { report } = await runShiftGuard(inputs(''), deps());
    expect(report.comparison).toBeUndefined();
    expect(report.gate.scope).toBe('all');
    expect(report.findings.every((f) => f.introduced === undefined)).toBe(true);
  });

  it('gateOn new passes when every blocking finding already exists on the target', async () => {
    const all = await runShiftGuard(inputs(''), deps());
    const existing: Baseline = {
      buildId: 3,
      branch: 'main',
      generatedAt: 'x',
      fingerprints: new Set(all.report.findings.map((f) => f.fingerprint)),
    };
    const { report } = await runShiftGuard(
      inputs('new'),
      deps(() => Promise.resolve(existing)),
    );
    expect(report.gate).toMatchObject({ status: 'passed-with-issues', blocking: 0, scope: 'new' });
    expect(report.comparison).toMatchObject({ new: 0, fixed: 0, baseline: { buildId: 3 } });

    const empty = { ...existing, fingerprints: new Set<string>() };
    const fresh = await runShiftGuard(
      inputs('new'),
      deps(() => Promise.resolve(empty)),
    );
    expect(fresh.report.gate.status).toBe('failed');
    expect(fresh.report.comparison?.new).toBe(all.report.summary.active);
  });

  it('gateOn new without a baseline falls back to all, with a warning', async () => {
    const d = deps(() => Promise.resolve(undefined));
    const { report } = await runShiftGuard(inputs('new'), d);
    expect(report.gate).toMatchObject({ status: 'failed', scope: 'all' });
    expect(report.warnings).toContain(
      'gateOn: new has no baseline report to compare with; every finding can block',
    );
  });

  it('a failing baseline never fails the scan', async () => {
    const d = deps(() => Promise.reject(new Error('HTTP 500 reading the baseline')));
    const { report, errors } = await runShiftGuard(inputs(''), d);
    expect(errors).toEqual([]);
    expect(report.comparison).toBeUndefined();
    expect(d.warn).toHaveBeenCalledWith(
      'Baseline comparison skipped: HTTP 500 reading the baseline',
    );
  });

  it('rejects an unknown gateOn', async () => {
    await expect(runShiftGuard(inputs('changed'), deps())).rejects.toBeInstanceOf(
      ConfigurationError,
    );
  });
});

describe('baselineSource', () => {
  const vars: Record<string, string> = {
    'Build.Reason': 'PullRequest',
    'System.PullRequest.TargetBranch': 'refs/heads/main',
    'System.DefinitionId': '4',
    'Build.BuildId': '99',
    'System.TeamProjectId': PROJECT,
    'System.CollectionUri': 'https://dev.azure.com/contoso',
  };
  const get =
    (o: Record<string, string | undefined> = {}) =>
    (n: string) =>
      n in o ? o[n] : vars[n];

  it('reads pull request variables', () => {
    expect(baselineSource(get())).toEqual({
      kind: 'ready',
      source: {
        collectionUri: 'https://dev.azure.com/contoso/',
        projectId: PROJECT,
        definitionId: 4,
        targetBranch: 'refs/heads/main',
        currentBuildId: 99,
      },
    });
  });

  it.each([
    [{ 'Build.Reason': 'Manual' }, /not a pull request/],
    [{ 'System.CollectionUri': 'nope' }, /not a URL/],
    [{ 'System.CollectionUri': 'http://dev.azure.com/x' }, /malformed/],
    [{ 'System.PullRequest.TargetBranch': 'refs/heads/../x' }, /malformed/],
    [{ 'System.PullRequest.TargetBranch': 'main' }, /malformed/],
    [{ 'System.DefinitionId': undefined }, /malformed/],
  ])('skips %o', (o, reason) => {
    const r = baselineSource(get(o));
    expect(r.kind === 'skip' ? r.reason : '').toMatch(reason);
  });
});

describe('loadBaseline', () => {
  const source: BaselineSource = {
    collectionUri: 'https://dev.azure.com/contoso/',
    projectId: PROJECT,
    definitionId: 4,
    targetBranch: 'refs/heads/main',
    currentBuildId: 99,
  };
  const api = `https://dev.azure.com/contoso/${PROJECT}/_apis/build/builds`;
  const att = (id: number) => `${api}/${String(id)}/attachments/shiftguard-report?api-version=7.1`;
  const fp = 'a'.repeat(32);

  function fake(routes: Record<string, unknown>): { fetchFn: Fetch; urls: string[] } {
    const urls: string[] = [];
    return {
      urls,
      fetchFn: (url, init) => {
        urls.push(url);
        expect(init.redirect).toBe('error');
        const key = Object.keys(routes).find((k) => url.startsWith(k));
        const body = key === undefined ? undefined : routes[key];
        if (body === undefined) return Promise.resolve(new Response('', { status: 404 }));
        return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
      },
    };
  }

  it('takes the newest build with a report, skipping itself and builds without one', async () => {
    const { fetchFn, urls } = fake({
      [`${api}?`]: { value: [{ id: 99 }, { id: 98 }, { id: 97 }] },
      [att(98)]: { value: [] },
      [att(97)]: { value: [{ _links: { self: { href: `${api}/97/attachments/x/report.json` } } }] },
      [`${api}/97/attachments/x/report.json`]: {
        schemaVersion: 1,
        generatedAt: '2026-12-20T00:00:00Z',
        findings: [{ fingerprint: fp }],
      },
    });
    const baseline = await loadBaseline(source, 'tok', fetchFn);
    expect(baseline).toEqual({
      buildId: 97,
      branch: 'main',
      generatedAt: '2026-12-20T00:00:00Z',
      fingerprints: new Set([fp]),
    });
    expect(urls[0]).toContain(
      'definitions=4&branchName=refs%2Fheads%2Fmain&statusFilter=completed',
    );
    expect(urls.some((u) => u.includes('/99/'))).toBe(false);
  });

  it('refuses attachment links outside the organization (token leak)', async () => {
    const { fetchFn } = fake({
      [`${api}?`]: { value: [{ id: 5 }] },
      [att(5)]: { value: [{ _links: { self: { href: 'https://evil.example/report.json' } } }] },
    });
    await expect(loadBaseline(source, 'tok', fetchFn)).rejects.toThrow(/outside the organization/);
  });

  it('returns undefined when nothing usable exists, and reports HTTP errors', async () => {
    expect(await loadBaseline(source, 'tok', fake({ [`${api}?`]: {} }).fetchFn)).toBeUndefined();
    const notReport = fake({
      [`${api}?`]: { value: [{ id: 5 }] },
      [att(5)]: { value: [{ _links: { self: { href: `${api}/5/r.json` } } }] },
      [`${api}/5/r.json`]: { hello: 1 },
    });
    expect(await loadBaseline(source, 'tok', notReport.fetchFn)).toBeUndefined();
    await expect(loadBaseline(source, 'tok', fake({}).fetchFn)).rejects.toThrow(/HTTP 404/);
  });

  it('refuses oversized answers', async () => {
    const fetchFn: Fetch = () =>
      Promise.resolve(
        new Response('{}', {
          status: 200,
          headers: { 'content-length': String(10 * 1024 * 1024) },
        }),
      );
    await expect(loadBaseline(source, 'tok', fetchFn)).rejects.toThrow(/too large/);
  });
});

describe('classifyChanges', () => {
  it('groups security-relevant files by kind', () => {
    const changes = classifyChanges(
      [
        '/shiftguard.yml',
        '/azure-pipelines.yml',
        '/.azure-pipelines/release.yaml',
        '/pipelines/build.yml',
        '/.github/workflows/ci.yml',
        '/.gitleaksignore',
        '/.github/CODEOWNERS',
        '/app/package-lock.json',
        '/app/requirements-dev.txt',
        '/src/App.csproj',
        '/infra/main.tf',
        '/Dockerfile',
        '/docker-compose.prod.yml',
        '/policies/custom.yml',
        '/src/index.ts',
        '/README.md',
      ],
      'policies/custom.yml',
    );
    expect(changes).toEqual([
      {
        kind: 'security-policy',
        level: 'review',
        paths: ['shiftguard.yml', 'policies/custom.yml'],
      },
      {
        kind: 'pipeline',
        level: 'review',
        paths: [
          'azure-pipelines.yml',
          '.azure-pipelines/release.yaml',
          'pipelines/build.yml',
          '.github/workflows/ci.yml',
        ],
      },
      { kind: 'scanner-config', level: 'review', paths: ['.gitleaksignore'] },
      { kind: 'access-control', level: 'review', paths: ['.github/CODEOWNERS'] },
      {
        kind: 'dependencies',
        level: 'info',
        paths: ['app/package-lock.json', 'app/requirements-dev.txt', 'src/App.csproj'],
      },
      {
        kind: 'infrastructure',
        level: 'info',
        paths: ['infra/main.tf', 'Dockerfile', 'docker-compose.prod.yml'],
      },
    ]);
  });

  it('caps the listed paths per kind', () => {
    const many = Array.from({ length: 30 }, (_, i) => `/svc${String(i)}/package.json`);
    expect(classifyChanges(many, null)[0]?.paths).toHaveLength(20);
    expect(classifyChanges(['/src/a.ts'], null)).toEqual([]);
  });
});

describe('summary order with gateOn: new', () => {
  it('lists blocking new findings before pre-existing ones and marks them', async () => {
    const { renderSummary } = await import('../src/report/markdown.js');
    const all = await runShiftGuard(inputs(''), deps());
    const crit = all.report.findings.filter((f) => f.severity === 'critical');
    const high = all.report.findings.find((f) => f.severity === 'high');
    if (high === undefined || crit.length === 0) throw new Error('fixture changed');
    const existing: Baseline = {
      buildId: 3,
      branch: 'main',
      generatedAt: 'x',
      fingerprints: new Set(
        all.report.findings.filter((f) => f !== high).map((f) => f.fingerprint),
      ),
    };
    const { report } = await runShiftGuard(
      inputs('new'),
      deps(() => Promise.resolve(existing)),
    );
    const rows = renderSummary(report)
      .split('\n')
      .filter((l) => l.endsWith('| trivy |'));
    expect(rows[0]).toContain('high 🆕');
    expect(rows[1]).toContain('critical |');
  });
});
