import type { DynamoDBRecord } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { archiveChanges, type Ports } from '../src/archive.js';
import { toEntry } from '../src/entry.js';

type Change = NonNullable<DynamoDBRecord['dynamodb']>;

function change(seq: number) {
  const Keys = { requestId: { S: 'req-1' }, seq: { N: String(seq) } };
  return {
    ApproximateCreationDateTime: 1_798_200_000,
    Keys,
    NewImage: { ...Keys, action: { S: 'approved' } },
    SequenceNumber: `10${String(seq)}`,
  };
}

function record(seq: number, patch: Partial<DynamoDBRecord> = {}, dynamodb: Change = {}) {
  const base: DynamoDBRecord = {
    eventID: `event${String(seq)}`,
    eventName: 'INSERT',
    dynamodb: { ...change(seq), ...dynamodb },
  };
  return { ...base, ...patch };
}

/** In-memory bucket that, like S3 with If-None-Match, never replaces an object. */
function fakePorts(failOn: (key: string) => unknown = () => undefined) {
  const objects = new Map<string, string>();
  const logs: { level: string; message: string; fields: Record<string, unknown> }[] = [];
  const ports: Ports = {
    createObject(key, body) {
      const failure = failOn(key);
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- on purpose
      if (failure !== undefined) return Promise.reject(failure);
      if (objects.has(key)) return Promise.resolve('exists');
      objects.set(key, body);
      return Promise.resolve('created');
    },
    log: (level, message, fields) => logs.push({ level, message, fields }),
  };
  return { ports, objects, logs };
}

const KEY_1 = 'requests/req-1/000001-event1.json';
const KEY_2 = 'requests/req-1/000002-event2.json';

describe('toEntry', () => {
  it('builds the key and a readable body', () => {
    const entry = toEntry(record(1));
    expect(entry.key).toBe(KEY_1);
    expect(JSON.parse(entry.body)).toEqual({
      operation: 'INSERT',
      at: new Date(1_798_200_000_000).toISOString(),
      new: { requestId: 'req-1', seq: 1, action: 'approved' },
    });
  });

  it('keeps sets and numbers that JavaScript cannot represent', () => {
    const entry = toEntry(
      record(1, {}, { NewImage: { big: { N: '9007199254740993' }, tags: { SS: ['a', 'b'] } } }),
    );
    expect(JSON.parse(entry.body)).toMatchObject({
      new: { big: '9007199254740993', tags: ['a', 'b'] },
    });
  });

  it('does not let an id leave its folder', () => {
    const Keys = { requestId: { S: '../other/x' }, seq: { N: '1234567' } };
    expect(toEntry(record(1, {}, { Keys })).key).toBe(
      'requests/..%2Fother%2Fx/1234567-event1.json',
    );
  });

  it('writes a null time when the stream gives none', () => {
    const { Keys, NewImage } = change(1);
    const dynamodb = { Keys, NewImage };
    expect(JSON.parse(toEntry(record(1, { dynamodb })).body)).toMatchObject({ at: null });
  });

  it.each([
    ['no keys', { dynamodb: {} }],
    ['no change', { dynamodb: undefined as never }],
    ['an empty id', { eventID: '' }],
  ])('rejects a record with %s', (_name, patch) => {
    expect(() => toEntry({ ...record(1), ...patch })).toThrow('Not a change of the audit table');
  });
});

describe('archiveChanges', () => {
  it('writes every record without error lines', async () => {
    const { ports, objects, logs } = fakePorts();
    expect(await archiveChanges(ports, [record(1), record(2)])).toEqual({ batchItemFailures: [] });
    expect([...objects.keys()]).toEqual([KEY_1, KEY_2]);
    expect(logs.filter((l) => l.level === 'error')).toEqual([]);
  });

  it('accepts a retry of records already written', async () => {
    const { ports, objects } = fakePorts();
    await archiveChanges(ports, [record(1)]);
    const before = objects.get(KEY_1);
    expect(await archiveChanges(ports, [record(1), record(2)])).toEqual({ batchItemFailures: [] });
    expect(objects.get(KEY_1)).toBe(before);
    expect(objects.size).toBe(2);
  });

  it.each(['MODIFY', 'REMOVE'] as const)('stores and reports a %s', async (eventName) => {
    const { ports, objects, logs } = fakePorts();
    const { NewImage, ...rest } = change(1);
    const dynamodb: Change = { ...rest, OldImage: NewImage };
    if (eventName === 'MODIFY') dynamodb.NewImage = { action: { S: 'rejected' } };
    await archiveChanges(ports, [record(1, { eventName, dynamodb })]);
    const body = JSON.parse(objects.get(KEY_1) ?? '') as Record<string, unknown>;
    expect(body).toMatchObject({ operation: eventName, old: { action: 'approved' } });
    expect(body['new']).toEqual(eventName === 'MODIFY' ? { action: 'rejected' } : undefined);
    expect(logs[0]).toEqual({
      level: 'error',
      message: 'audit record changed',
      fields: { operation: eventName, requestId: 'req-1', seq: '1', key: KEY_1 },
    });
  });

  it('reports tampering even when the bucket fails', async () => {
    const { ports, logs } = fakePorts(() => new Error('down'));
    await archiveChanges(ports, [record(1, { eventName: 'MODIFY' })]);
    expect(logs.map((l) => l.message)).toEqual([
      'audit record changed',
      'audit record not archived',
    ]);
  });

  it('stops at the first failure so that the order is kept', async () => {
    const { ports, objects, logs } = fakePorts((key) => (key === KEY_2 ? 'slow down' : undefined));
    expect(await archiveChanges(ports, [record(1), record(2), record(3)])).toEqual({
      batchItemFailures: [{ itemIdentifier: '102' }],
    });
    expect([...objects.keys()]).toEqual([KEY_1]);
    expect(logs).toEqual([
      {
        level: 'error',
        message: 'audit record not archived',
        fields: { eventId: 'event2', error: 'slow down' },
      },
    ]);
  });

  it('retries the whole batch when the failed record has no sequence number', async () => {
    const { ports } = fakePorts();
    expect(await archiveChanges(ports, [{ eventID: 'x', eventName: 'INSERT' }])).toEqual({
      batchItemFailures: [{ itemIdentifier: '' }],
    });
  });
});
