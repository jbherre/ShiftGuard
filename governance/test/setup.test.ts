import { describe, expect, it } from 'vitest';
import { CONFIG_BRANCH } from '@shiftguard/core/governance';
import { audit } from '../src/events.js';
import { readRuns } from '../src/findings.js';
import { memoryBackend } from '../src/memory.js';
import type { Policy } from '../src/ports.js';
import { load, readConfig } from '../src/registry.js';
import { CONFIG, TEAMS, sampleRun } from '../src/sample.js';
import {
  checkPolicies,
  createMissing,
  expectedPolicies,
  health,
  initialize,
} from '../src/setup.js';
import { NOW, World, laura, marco, report } from './world.js';

const empty = (patch = {}) => memoryBackend({ me: laura, teams: TEAMS, ...patch });
const expected = expectedPolicies(CONFIG, 'repo-1');
const all = Object.values(expected);
const weaken = (p: Policy, settings: Record<string, unknown>): Policy => ({
  ...p,
  settings: { ...p.settings, ...settings },
});

describe('the wizard', () => {
  it('writes the files and four policies, once', async () => {
    const b = empty();
    expect((await load(b, new Map(), NOW)).setup).toBe('not-configured');
    await initialize(b, CONFIG);
    const { setup, config, files } = await readConfig(b);
    expect({ setup, config }).toEqual({ setup: 'ready', config: CONFIG });
    expect(files.map((f) => f.path)).toEqual(['/shiftguard.json', '/README.md']);
    expect(b.policiesNow).toEqual(all);
    await initialize(b, CONFIG);
    expect(b.policiesNow).toHaveLength(4);
  });

  it('keeps the README that is there and says what is wrong', async () => {
    const b = empty();
    const add = (path: string, content: string, base?: string) =>
      b.push({
        branch: CONFIG_BRANCH,
        base,
        message: 'x',
        changes: [{ type: 'add', path, content }],
      });
    await add('/readme.md', 'Mine');
    await initialize(b, CONFIG);
    const head = (await b.branches()).get(CONFIG_BRANCH);
    expect(await b.read('/readme.md', head ?? '')).toBe('Mine');
    expect((await b.files(head ?? '')).map((f) => f.path)).not.toContain('/README.md');
    await add('/shiftguard.json', '{', head);
    expect((await readConfig(b)).setup).toBe('bad-config');
  });

  it('needs the repository, and two different teams', async () => {
    const none = empty({ repository: false });
    expect((await load(none, new Map(), NOW)).setup).toBe('no-repository');
    await expect(initialize(none, CONFIG)).rejects.toThrow('404');
    await expect(createMissing(empty({ repository: false }), CONFIG)).rejects.toThrow('404');
    const { security } = CONFIG.approvers;
    await expect(
      initialize(empty(), { ...CONFIG, approvers: { security, risk: security } }),
    ).rejects.toThrow();
  });
});

describe('the health check', () => {
  const check = (policies: Policy[]) => checkPolicies(policies, CONFIG, 'repo-1');

  it('accepts what the wizard creates and tells apart weak and missing', () => {
    expect(check(all)).toEqual({ reviewers: 'ok', security: 'ok', risk: 'ok', squash: 'ok' });
    expect(check([])).toEqual({
      ...{ reviewers: 'missing', security: 'missing', risk: 'missing', squash: 'missing' },
    });
  });

  it.each([
    ['reviewers', { creatorVoteCounts: true }],
    ['reviewers', { blockLastPusherVote: false }],
    ['reviewers', { resetOnSourcePush: false, resetRejectionsOnSourcePush: false }],
    ['reviewers', { allowDownvotes: true }],
    ['security', { filenamePatterns: ['/requests/*'] }],
    ['security', { requiredReviewerIds: [CONFIG.approvers.security.id, 'other'] }],
    ['security', { addedFilesOnly: true }],
    [
      'security',
      { filenamePatterns: ['/requests/*', '/revocations/*', '/shiftguard.json', '!/requests/*'] },
    ],
    ['risk', { creatorVoteCounts: true }],
    ['squash', { allowNoFastForward: true }],
  ] as const)('sees a weaker %s: %o', (name, settings) => {
    expect(check([weaken(expected[name], settings)])[name]).toBe('weak');
  });

  it('counts the ones of the whole project, not the ones of other branches or turned off', () => {
    const at = (scope: Policy['settings']['scope']) =>
      check([weaken(expected.squash, { scope })]).squash;
    expect(at([{ repositoryId: null, refName: 'refs/heads/', matchKind: 'Prefix' }])).toBe('ok');
    expect(at([{ repositoryId: 'REPO-1', refName: null }])).toBe('ok');
    expect(at([{ repositoryId: 'repo-1', refName: 'refs/heads/dev', matchKind: 'Exact' }])).toBe(
      'missing',
    );
    expect(at([{ repositoryId: null, refName: null, matchKind: 'DefaultBranch' }])).toBe('missing');
    expect(at([{ repositoryId: 'repo-2', refName: CONFIG_BRANCH }])).toBe('missing');
    expect(check([{ ...expected.squash, isBlocking: false }]).squash).toBe('weak');
  });

  it('adds what is missing without touching the rest, and sees who is in both teams', async () => {
    const b = empty({
      teams: TEAMS.map((t) => ({ ...t, members: t.name === 'Security' ? [] : [marco] })),
    });
    const weak = weaken(expected.squash, { allowRebase: true });
    b.policiesNow.push(weak);
    expect(await health(b, CONFIG)).toMatchObject({
      policies: { squash: 'weak', risk: 'missing' },
      ...{ overlap: [], empty: ['security'] },
    });
    await createMissing(b, CONFIG);
    expect(b.policiesNow[0]).toBe(weak);
    expect(b.policiesNow).toHaveLength(5);
    const both = empty({ teams: TEAMS.map((t) => ({ ...t, members: [marco] })) });
    expect((await health(both, CONFIG)).overlap).toEqual([marco.name]);
  });
});

describe('the findings', () => {
  const where = { organization: 'contoso', project: 'Store' };

  it('joins the pipelines of a repository with the worst severity of each finding', () => {
    const milder = structuredClone(report);
    const [first] = milder.findings;
    if (first === undefined) throw new Error('No findings');
    first.severity = 'low';
    first.severitySource = 'override';
    const worst = report.findings[0]?.severity;
    const runs = [
      sampleRun(milder, 1, 'one', { repository: 'api' }),
      sampleRun(report, 2, 'two', { repository: 'api', mode: 'azure-devops' }),
    ];
    const { findings, pipelines } = readRuns(runs, where);
    const same = findings.filter((f) => f.target.fingerprint === first.fingerprint);
    expect(same).toHaveLength(1);
    expect(same[0]?.target).toMatchObject({ severity: worst, severityOverridden: true });
    expect(pipelines.map((p) => p.governed)).toEqual([false, true]);
    expect(findings.at(-1)?.active).toBe(false);
  });

  it('cannot use a report that does not say its repository', () => {
    const old = sampleRun(report, 1, 'old');
    delete old.report.source;
    const { findings, pipelines } = readRuns([old], where);
    expect(findings).toEqual([]);
    expect(pipelines[0]).not.toHaveProperty('repository');
  });
});

it('keeps working with what the reports and the repository may lack', async () => {
  const w = await World.start();
  const id = await w.ask('medium');
  await w.decide(marco, id, 'approve');
  const { backend: b } = w;
  // Someone pushed a revocation by hand, without a pull request: it only lowers the risk.
  const push = async (path: string, content: string) =>
    b.push({
      ...{ branch: CONFIG_BRANCH, base: (await b.branches()).get(CONFIG_BRANCH), message: 'x' },
      changes: [{ type: 'add', path, content }],
    });
  await push(`/revocations/${id}.json`, 'not json');
  expect((await w.as(laura)).records[0]).toMatchObject({
    phase: 'revoked',
    revoked: { comment: '', by: { name: '-' } },
  });
  await push(`/revocations/${id}.json`, '{}');
  expect((await w.as(laura)).records[0]?.revoked?.comment).toBe('');
  b.members = () => Promise.reject(new Error('Forbidden'));
  const snapshot = await w.as(marco);
  expect(snapshot.roles).toEqual(['Developer', 'SecurityApprover']);
  const { events } = await audit(b, snapshot);
  expect(events.map((e) => e.action).sort()).toEqual(['approve', 'revoke', 'submit']);

  const github = sampleRun(report, 1, 'api', { repository: 'octo/api' });
  if (github.report.source !== undefined) github.report.source.provider = 'github';
  delete github.url;
  const { pipelines } = readRuns([github], { organization: 'contoso', project: 'Store' });
  expect(pipelines[0]).toMatchObject({ repository: 'github.com/octo/api' });
  expect(pipelines[0]).not.toHaveProperty('url');
});
