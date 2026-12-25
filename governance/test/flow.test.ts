import { describe, expect, it } from 'vitest';
import { CONFIG_BRANCH, repositoryHash } from '@shiftguard/core/governance';
import {
  codeOf,
  createRequest,
  decideRequest,
  decideRevocation,
  describePull,
  escapeMarkdown,
  resubmitRequest,
  revokeRequest,
  unescapeMarkdown,
} from '../src/actions.js';
import { audit, historyOf } from '../src/events.js';
import { findingKey } from '../src/findings.js';
import { AdoError, BranchMoved } from '../src/ports.js';
import { actionsOf, canDecideRevocation, canRevoke, parseBranch, rowOf } from '../src/registry.js';
import { exportFile, readImport } from '../src/transfer.js';
import { NOW, World, draft, ines, laura, marco, record } from './world.js';

const actions = async (w: World, id: string) =>
  (await historyOf(w.backend, await w.as(laura), record(await w.as(laura), id))).map(
    (e) => e.action,
  );

describe('requesting', () => {
  it('opens a pull request with one new file and waits for security', async () => {
    const w = await World.start();
    const id = await w.ask('critical');
    expect(id).toBe('EXC-2026-0001');
    const r = record(await w.as(laura), id);
    expect(r).toMatchObject({ phase: 'pending-security', stages: ['security', 'risk'] });
    expect(r.path).toBe(
      `/requests/two-approvals/${id}.${repositoryHash(r.file.target.repository)}.${r.file.target.fingerprint}.json`,
    );
    expect(r.pull.branch).toBe(`refs/heads/exceptions/${id}`);
    expect(await w.ask('critical', 1)).toBe('EXC-2026-0002');
  });

  it('puts a finding of low risk in the folder of one approval', async () => {
    const w = await World.start();
    const id = await w.ask('medium');
    const r = record(await w.as(laura), id);
    expect(r.stages).toEqual(['security']);
    expect(r.path).toContain('/requests/one-approval/');
  });

  it('refuses a second request and a date too late, with a code to explain it', async () => {
    const w = await World.start();
    await w.ask('critical');
    await expect(w.ask('critical')).rejects.toMatchObject({ code: 'already-open' });
    const snapshot = await w.as(laura);
    const other = await w.finding('critical', 1);
    const late = { ...draft, expires: '2028-01-01' };
    const error: unknown = await createRequest(w.backend, snapshot, other, late, NOW).catch(
      (e: unknown) => e,
    );
    expect(codeOf(error)).toBe('too-long');
  });

  it('takes the next number when someone else was faster, and stops trying', async () => {
    const w = await World.start();
    const { push } = w.backend;
    let taken = 1;
    w.backend.push = (change) =>
      taken-- > 0 ? Promise.reject(new BranchMoved(change.branch)) : push(change);
    expect(await w.ask('critical')).toBe('EXC-2026-0002');
    taken = 99;
    const error: unknown = await w.ask('critical', 1).catch((e: unknown) => e);
    expect(codeOf(error)).toBe('changed-meanwhile');
    expect(taken).toBe(94);
  });

  it('writes what people say as text in the pull request', () => {
    const evil = '[click](https://evil.example) @<all> <img src=x> #1';
    const text = escapeMarkdown(evil);
    expect(text).not.toMatch(/(^|[^\\])[[\]()<>@#]/);
    expect(unescapeMarkdown(text)).toBe(evil);
    const target = {
      ...{
        repository: 'contoso/Store/api',
        pipeline: 'contoso/Store/1',
        fingerprint: 'a'.repeat(32),
      },
      ...{ tool: 'trivy', ruleId: 'CVE-1', title: evil, severity: 'high' as const },
    };
    const long = describePull(target, { ...draft, reason: `one\ntwo ${'x'.repeat(5000)}` });
    expect(long).toContain('one two');
    expect(long.length).toBeLessThanOrEqual(4000);
  });
});

describe('deciding', () => {
  it('needs both teams, and two different people', async () => {
    const w = await World.start();
    const id = await w.ask('critical');
    expect(actionsOf(record(await w.as(laura), id), await w.as(laura), NOW)).toEqual(['withdraw']);
    const early = await w.as(ines);
    expect(actionsOf(record(early, id), early, NOW)).toEqual([]);
    await w.decide(marco, id, 'approve');
    const again = await w.as(marco);
    expect(record(again, id).phase).toBe('pending-risk');
    expect(actionsOf(record(again, id), again, NOW)).toEqual([]);
    const row = rowOf(record(await w.as(ines), id), await w.as(ines), NOW);
    expect(row).toMatchObject({ waitsForMe: true, mine: false, daysLeft: 9 });
    await w.decide(ines, id, 'approve');
    const done = record(await w.as(laura), id);
    expect(done).toMatchObject({ phase: 'expiring-soon', untrusted: false });
    expect([...done.approvals]).toEqual([
      ['security', marco.name],
      ['risk', ines.name],
    ]);
    expect(await actions(w, id)).toEqual(['submit', 'approve', 'approve']);
  });

  it('asks for changes, and the answer drops the votes and is approved again', async () => {
    const w = await World.start();
    const id = await w.ask('critical');
    await w.decide(marco, id, 'request-changes', 'Say what protects it *now*.');
    const snapshot = await w.as(laura);
    const asked = record(snapshot, id);
    expect(asked.phase).toBe('changes-requested');
    const next = { ...draft, reason: 'Behind the firewall until the release.' };
    await resubmitRequest(w.backend, snapshot, asked, next, NOW);
    const after = record(await w.as(laura), id);
    expect(after).toMatchObject({ phase: 'pending-security', path: asked.path });
    expect(after.file.draft).toEqual(next);
    expect(after.file.createdAt).toBe(asked.file.createdAt);
    const events = await historyOf(w.backend, snapshot, after);
    expect(events.map((e) => e.action)).toEqual(['submit', 'request-changes', 'resubmit']);
    expect(events[1]).toMatchObject({
      by: marco.name,
      comment: 'Say what protects it *now*.',
      roles: ['SecurityApprover'],
    });
  });

  it('does not let anyone vote over a text they have not read', async () => {
    const w = await World.start();
    const id = await w.ask('critical');
    const read = await w.as(marco);
    const { pull, commit, path } = record(read, id);
    await w.backend.push({
      ...{ branch: pull.branch, base: commit, message: 'x' },
      changes: [{ type: 'edit', path, content: '{}' }],
    });
    await expect(
      decideRequest(w.backend, read, record(read, id), 'approve', 'Looks good to me.', NOW),
    ).rejects.toMatchObject({ code: 'changed-meanwhile' });
    expect((await w.backend.pull(pull.id)).votes).toEqual([]);
    // What is there now is not a request.
    const now = await w.as(marco);
    expect(now.records).toEqual([]);
    expect(now.ignored).toEqual([pull.branch]);
  });

  it('does not approve what brings more files or describes another finding', async () => {
    const w = await World.start();
    const id = await w.ask('critical');
    const { pull, commit, path, file } = record(await w.as(laura), id);
    const push = async (base: string, content: string, at = path) => {
      await w.backend.push({
        ...{ branch: pull.branch, base, message: 'x' },
        changes: [{ type: at === path ? 'edit' : 'add', path: at, content }],
      });
      const snapshot = await w.as(marco);
      return { snapshot, r: record(snapshot, id) };
    };
    const target = { ...file.target, ruleId: 'HARMLESS-1' };
    const other = await push(commit, JSON.stringify({ ...file, target }));
    expect(other.r).toMatchObject({ misleading: true, extra: false });
    const more = await push(other.r.commit, JSON.stringify(file), '/requests/more.json');
    expect(more.r.extra).toBe(true);
    for (const { snapshot, r } of [other, more]) {
      expect(actionsOf(r, snapshot, NOW)).not.toContain('approve');
      expect(actionsOf(r, snapshot, NOW)).toContain('reject');
      await expect(
        decideRequest(w.backend, snapshot, r, 'approve', 'Looks good to me.', NOW),
      ).rejects.toMatchObject({ code: 'wrong-state' });
    }
  });

  it('asks both teams when an earlier one cannot be trusted', async () => {
    const w = await World.start();
    const first = await w.ask('medium');
    const { pull, file } = record(await w.as(laura), first);
    w.backend.bypass(pull.id);
    const later = new Date('2027-01-10T12:00:00Z');
    const snapshot = await w.as(laura, later);
    const finding = snapshot.findings.find((f) => f.target.fingerprint === file.target.fingerprint);
    if (finding === undefined) throw new Error('No finding');
    const again = { ...draft, expires: '2027-01-20' };
    const id = await createRequest(w.backend, snapshot, finding, again, later);
    const r = record(await w.as(laura, later), id);
    expect(r).toMatchObject({ doubtful: true, stages: ['security', 'risk'] });
    expect(r.path).toContain('/requests/two-approvals/');
  });

  it('opens the pull request again when the answer is lost, once', async () => {
    const w = await World.start();
    const { openPull } = w.backend;
    let fails = 1;
    // It was opened, but nobody heard.
    w.backend.openPull = async (p) => {
      const id = await openPull(p);
      if (fails-- > 0) throw new Error('timeout');
      return id;
    };
    await w.ask('critical');
    fails = 0;
    w.backend.openPull = (p) =>
      fails++ === 0 ? Promise.reject(new Error('timeout')) : openPull(p);
    await w.ask('critical', 1);
    expect(await w.backend.pulls()).toHaveLength(2);
    w.backend.openPull = () => Promise.reject(new AdoError(403, 'Opening'));
    await expect(w.ask('medium')).rejects.toThrow('403');
  });

  it('closes what is rejected or withdrawn, and keeps it in the list', async () => {
    const w = await World.start();
    const no = await w.ask('critical');
    await w.decide(marco, no, 'reject', 'The fix is a patch version.');
    expect(record(await w.as(laura), no).phase).toBe('rejected');
    expect(await actions(w, no)).toEqual(['submit', 'reject']);
    const mine = await w.ask('critical');
    expect(mine).toBe('EXC-2026-0002');
    await w.decide(laura, mine, 'withdraw');
    expect(record(await w.as(laura), mine).phase).toBe('withdrawn');
    expect(await actions(w, mine)).toEqual(['submit', 'withdraw']);
    const { events, all } = await audit(w.backend, await w.as(laura));
    expect(all).toBe(2);
    expect(events).toHaveLength(4);
    expect(events[0]?.action).toBe('withdraw');
  });

  it('says when a request entered without the approvals', async () => {
    const w = await World.start();
    const id = await w.ask('critical');
    w.backend.bypass(record(await w.as(laura), id).pull.id);
    expect(record(await w.as(laura), id).untrusted).toBe(true);
    expect(exportFile(await w.as(laura), NOW).exceptions).toEqual([]);
  });

  it('ignores a file that nobody asked for in a pull request', async () => {
    const w = await World.start();
    const head = (await w.backend.branches()).get(CONFIG_BRANCH);
    const path = `/requests/one-approval/EXC-2026-0009.${'0'.repeat(8)}.${'a'.repeat(32)}.json`;
    await w.backend.push({
      ...{ branch: CONFIG_BRANCH, base: head, message: 'x' },
      changes: [{ type: 'add', path, content: 'not json' }],
    });
    const snapshot = await w.as(laura);
    expect(snapshot.ignored).toEqual([path]);
    // The number is taken anyway.
    expect(await w.ask('critical')).toBe('EXC-2026-0010');
  });
});

describe('revoking', () => {
  const approved = async () => {
    const w = await World.start();
    const id = await w.ask('medium');
    await w.decide(marco, id, 'approve');
    return { w, id };
  };

  it('adds a file that security accepts, and the request stays', async () => {
    const { w, id } = await approved();
    const s = await w.as(laura);
    expect(canRevoke(record(s, id), s)).toBe(true);
    await revokeRequest(w.backend, s, record(s, id), 'It is already fixed.', NOW);
    const own = await w.as(laura);
    expect(record(own, id).phase).toBe('expiring-soon');
    expect(canRevoke(record(own, id), own)).toBe(false);
    expect(canDecideRevocation(record(own, id), own)).toBe(false);
    await expect(
      decideRevocation(w.backend, own, record(own, id), 'approve', 'Yes, revoke it.'),
    ).rejects.toMatchObject({ code: 'wrong-state' });
    const m = await w.as(marco);
    expect(rowOf(record(m, id), m, NOW).waitsForMe).toBe(true);
    await decideRevocation(w.backend, m, record(m, id), 'approve', 'Yes, revoke it.');
    const after = await w.as(laura);
    expect(record(after, id)).toMatchObject({
      phase: 'revoked',
      revoked: { by: laura, comment: 'It is already fixed.' },
    });
    expect(await actions(w, id)).toEqual(['submit', 'approve', 'revoke']);
    await expect(
      revokeRequest(w.backend, after, record(after, id), 'Once more.', NOW),
    ).rejects.toMatchObject({ code: 'wrong-state' });
  });

  it('refuses a revocation that someone closed meanwhile, and a stale one', async () => {
    const { w, id } = await approved();
    const s = await w.as(laura);
    await revokeRequest(w.backend, s, record(s, id), 'It is already fixed.', NOW);
    const m = await w.as(marco);
    const r = record(m, id);
    await w.backend.abandon(r.revocation?.pull.id ?? 0);
    await expect(
      decideRevocation(w.backend, m, r, 'approve', 'Yes, revoke it.'),
    ).rejects.toMatchObject({ code: 'changed-meanwhile' });
    w.backend.branches = () => Promise.resolve(new Map<string, string>());
    await expect(revokeRequest(w.backend, s, record(s, id), 'Fixed.', NOW)).rejects.toMatchObject({
      code: 'not-found',
    });
    const finding = await w.finding('critical').catch(() => s.findings[0]);
    if (finding === undefined) throw new Error('No finding');
    await expect(createRequest(w.backend, s, finding, draft, NOW)).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  it('can be asked again after a no', async () => {
    const { w, id } = await approved();
    const s = await w.as(laura);
    await revokeRequest(w.backend, s, record(s, id), 'It is already fixed.', NOW);
    const m = await w.as(marco);
    await decideRevocation(w.backend, m, record(m, id), 'reject', 'It is not fixed yet.');
    const again = await w.as(laura);
    expect(record(again, id).phase).toBe('expiring-soon');
    await revokeRequest(w.backend, again, record(again, id), 'Now it is fixed.', NOW);
    expect(record(await w.as(laura), id).revocation).toBeDefined();
  });

  it('shows the reason, and refuses a pull request that does something else', async () => {
    const { w, id } = await approved();
    const s = await w.as(laura);
    // Someone took the name of the branch before.
    const base = (await w.backend.branches()).get(CONFIG_BRANCH);
    const taken = `refs/heads/exceptions/revoke-${id}`;
    const planted = [{ type: 'add' as const, path: '/planted.json', content: '{}' }];
    await w.backend.push({ branch: taken, base, message: 'x', changes: planted });
    await revokeRequest(w.backend, s, record(s, id), 'It is already fixed.', NOW);
    const m = await w.as(marco);
    const { revocation } = record(m, id);
    expect(revocation).toMatchObject({ reason: 'It is already fixed.', extra: false });
    expect(revocation?.pull.branch).toBe(`${taken}.2`);
    await w.backend.push({
      ...{ branch: `${taken}.2`, base: revocation?.commit, message: 'x', changes: planted },
    });
    await expect(
      decideRevocation(w.backend, m, record(m, id), 'approve', 'Yes, revoke it.'),
    ).rejects.toMatchObject({ code: 'changed-meanwhile' });
    const now = await w.as(marco);
    expect(record(now, id).revocation?.extra).toBe(true);
    await expect(
      decideRevocation(w.backend, now, record(now, id), 'approve', 'Yes, revoke it.'),
    ).rejects.toMatchObject({ code: 'wrong-state' });
    await decideRevocation(w.backend, now, record(now, id), 'reject', 'It brings more files.');
    expect(record(await w.as(marco), id).revocation).toBeUndefined();
  });

  it('counts the renewals when it expires and is asked again', async () => {
    const { w, id } = await approved();
    const later = new Date('2027-01-10T12:00:00Z');
    const s = await w.as(laura, later);
    expect(record(s, id).phase).toBe('expired');
    const finding = record(s, id).finding;
    if (finding === undefined) throw new Error('No finding');
    const next = await createRequest(
      w.backend,
      s,
      finding,
      { ...draft, expires: '2027-01-20' },
      later,
    );
    expect(next).toBe('EXC-2027-0001');
    expect(record(await w.as(laura, later), next)).toMatchObject({
      renewals: 1,
      stages: ['security'],
    });
  });
});

describe('moving to the other mode', () => {
  it('exports what is in force and reads it back without the approvals counting', async () => {
    const w = await World.start();
    const id = await w.ask('medium');
    await w.decide(marco, id, 'approve');
    await w.ask('critical');
    const snapshot = await w.as(laura);
    const file = exportFile(snapshot, NOW);
    expect(file.exceptions).toMatchObject([
      { id, requester: laura.name, approvals: [{ stage: 'security', by: marco.name }] },
    ]);
    const [item] = readImport(JSON.stringify(file), snapshot.findings) ?? [];
    expect(item?.finding && findingKey(item.finding.target)).toBe(
      findingKey(record(snapshot, id).file.target),
    );
    expect(readImport(JSON.stringify(file), [])?.[0]?.finding).toBeUndefined();
    expect(readImport('{', [])).toBeUndefined();
    expect(readImport('{"schemaVersion":2}', [])).toBeUndefined();
    expect(readImport('x'.repeat(6 * 1024 * 1024), [])).toBeUndefined();
  });
});

it('only understands its own branches', () => {
  expect(parseBranch('refs/heads/exceptions/EXC-2026-0001')?.revokes).toBe(false);
  expect(parseBranch('refs/heads/exceptions/revoke-EXC-2026-0001')?.revokes).toBe(true);
  expect(parseBranch('refs/heads/exceptions/other')).toBeUndefined();
  expect(parseBranch('refs/heads/feature')).toBeUndefined();
});
