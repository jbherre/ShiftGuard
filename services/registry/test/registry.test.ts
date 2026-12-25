import { marshall } from '@aws-sdk/util-dynamodb';
import type { DynamoDBRecord } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { publishedSchema } from '@shiftguard/core/governance';
import { decide, submit, type Actor, type Change } from '@shiftguard/core/requests';
import { publishChanges, type Ports } from '../src/publish.js';
import { repositoryPrefix, segment, type Publication } from '../src/publication.js';

const NOW = new Date('2026-12-01T10:00:00Z');
const person = (name: string, role: Actor['roles'][number]): Actor => ({
  subject: `subject-of-${name}`,
  email: `${name}@example.test`,
  roles: [role],
});
const DEV = person('dev', 'Developer');
const SEC = person('sec', 'SecurityApprover');

function story(repository = 'acme/Shop Online/web'): [Change, Change, Change] {
  const target = {
    ...{ repository, pipeline: 'acme/Shop Online/7', fingerprint: 'a'.repeat(32) },
    ...{ tool: 'trivy', ruleId: 'CVE-1', title: 'A problem', severity: 'low' as const },
  };
  const draft = {
    type: 'false-positive' as const,
    reason: 'It is never called.',
    evidence: 'The function is not in the bundle.',
    expires: '2026-12-20',
  };
  const asked = submit({ id: 'EXC-2026-0001', draft, target }, DEV, NOW);
  const options = { comment: 'Checked in the code.', current: target, now: NOW };
  const approved = decide(asked.request, 'approve', SEC, options);
  return [asked, approved, decide(approved.request, 'revoke', SEC, options)];
}

const record = ({ event }: Change, eventName: DynamoDBRecord['eventName'] = 'INSERT') =>
  ({
    eventID: `event${String(event.seq)}`,
    eventName,
    dynamodb: {
      Keys: { requestId: { S: event.requestId } },
      NewImage: marshall(event, { removeUndefinedValues: true }),
      SequenceNumber: `10${String(event.seq)}`,
    },
  }) as DynamoDBRecord;

/** Like S3: every write gives another ETag, and only replaces the object it was told to. */
function bucket() {
  const objects = new Map<string, Publication & { etag: string }>();
  const logs: { level: string; message: string; fields: Record<string, unknown> }[] = [];
  const hooks = { beforeWrite: () => undefined as unknown };
  let writes = 0;
  const ports: Ports = {
    current: (key) => Promise.resolve(objects.get(key)),
    write: async (publication, replaces) => {
      await hooks.beforeWrite();
      if (objects.get(publication.key)?.etag !== replaces?.etag) return false;
      writes += 1;
      objects.set(publication.key, { ...publication, etag: `"${String(writes)}"` });
      return true;
    },
    log: (level, message, fields) => logs.push({ level, message, fields }),
  };
  const read = (key = KEY) => JSON.parse(objects.get(key)?.body ?? 'null') as unknown;
  return { ports, objects, logs, hooks, read };
}
const KEY = 'registry/acme/Shop%20Online/web/EXC-2026-0001.json';
const REVOKED = { schemaVersion: 1, id: 'EXC-2026-0001', revoked: true };
const fine = { batchItemFailures: [] };

describe('where it is published', () => {
  it('encodes each part, so that no name reaches another folder', () => {
    expect(segment("a b/c?*'(ñ)~_.-")).toBe('a%20b%2Fc%3F%2A%27%28%C3%B1%29~_.-');
    expect(repositoryPrefix('acme/../web')).toBe('registry/acme/%2E%2E/web/');
    expect(repositoryPrefix('acme/Shop/group/web')).toBe('registry/acme/Shop/group%2Fweb/');
    expect(repositoryPrefix('github.com/acme/web')).toBe('registry/github.com/acme/web/');
  });

  it('has no place for a repository without a complete name', () => {
    for (const id of ['?acme/Shop/7', 'acme/Shop', 'acme//web', 'acme/Shop/']) {
      expect(repositoryPrefix(id), id).toBeUndefined();
    }
  });
});

describe('publishChanges', () => {
  it('publishes an approval in the format of the task, without naming people', async () => {
    const b = bucket();
    const [asked, approved] = story();
    expect(await publishChanges(b.ports, [record(asked)])).toEqual(fine);
    expect(b.objects.size).toBe(0);
    expect(await publishChanges(b.ports, [record(approved)])).toEqual(fine);
    const published = publishedSchema.parse(b.read());
    expect(published).toMatchObject({ id: 'EXC-2026-0001', renewals: 0 });
    expect(published.approvals).toMatchObject([{ stage: 'security' }]);
    expect(published.approvals[0]?.by).not.toBe(published.requester);
    expect(JSON.stringify(published)).not.toMatch(/example\.test|subject-of/);
  });

  it('leaves a mark when it is revoked, and an old approval does not bring it back', async () => {
    const b = bucket();
    const [, approved, revoked] = story();
    await publishChanges(b.ports, [record(approved), record(revoked)]);
    expect(b.read()).toEqual(REVOKED);
    expect(publishedSchema.safeParse(b.read()).success).toBe(false);
    await publishChanges(b.ports, [record(approved)]);
    expect(b.read()).toEqual(REVOKED);

    const late = bucket();
    await publishChanges(late.ports, [record(revoked), record(approved)]);
    expect(late.read()).toEqual(REVOKED);
  });

  it('looks again when someone wrote in between', async () => {
    const b = bucket();
    const [, approved, revoked] = story();
    let first = true;
    b.hooks.beforeWrite = async () => {
      if (!first) return;
      first = false;
      await publishChanges(b.ports, [record(revoked)]);
    };
    expect(await publishChanges(b.ports, [record(approved)])).toEqual(fine);
    expect(b.read()).toEqual(REVOKED);
  });

  it('stops at the first one that S3 does not take, to keep the order', async () => {
    const b = bucket();
    const [, approved, revoked] = story();
    b.hooks.beforeWrite = () => Promise.reject(new Error('Slow down'));
    expect(await publishChanges(b.ports, [record(approved), record(revoked)])).toEqual({
      batchItemFailures: [{ itemIdentifier: '102' }],
    });
    expect(b.logs).toMatchObject([
      { level: 'error', message: 'registry not updated', fields: { error: 'Error: Slow down' } },
    ]);
    // Without a position, the whole batch is tried again.
    const unknown = record(approved);
    delete unknown.dynamodb?.SequenceNumber;
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- on purpose
    b.hooks.beforeWrite = () => Promise.reject('closed');
    expect(await publishChanges(b.ports, [unknown])).toEqual({
      batchItemFailures: [{ itemIdentifier: '' }],
    });
  });

  it('gives up when the object never stops changing', async () => {
    const b = bucket();
    b.ports.write = () => Promise.resolve(false);
    const [, approved] = story();
    expect((await publishChanges(b.ports, [record(approved)])).batchItemFailures).toHaveLength(1);
  });

  it('ignores records changed or deleted by hand', async () => {
    const b = bucket();
    const [, approved] = story();
    await publishChanges(b.ports, [record(approved, 'MODIFY'), record(approved, 'REMOVE')]);
    expect(b.objects.size).toBe(0);
  });

  it('one that cannot be read is said and does not hold back the next ones', async () => {
    const b = bucket();
    const [, approved, revoked] = story();
    const broken = structuredClone(approved);
    broken.event.request.draft.reason = '';
    const empty: DynamoDBRecord = { eventName: 'INSERT' };
    expect(await publishChanges(b.ports, [record(broken), empty, record(revoked)])).toEqual(fine);
    expect(b.read()).toEqual(REVOKED);
    const refused = b.logs.filter((l) => l.message === 'exception not published');
    expect(refused).toMatchObject([
      { level: 'error', fields: { requestId: 'EXC-2026-0001', error: 'ZodError' } },
      { level: 'error', fields: { error: 'Error' } },
    ]);
  });

  it('does not publish for a repository without a name', async () => {
    const b = bucket();
    const [, approved] = story('?acme/Shop Online/7');
    expect(await publishChanges(b.ports, [record(approved)])).toEqual(fine);
    expect(b.objects.size).toBe(0);
  });
});
