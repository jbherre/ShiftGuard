import type { DynamoDBBatchResponse, DynamoDBRecord } from 'aws-lambda';
import { eventOf, publicationOf, type Publication } from './publication.js';

export interface Current {
  etag: string;
  version: number;
}
export interface Ports {
  /** What is published now, or undefined. */
  current(key: string): Promise<Current | undefined>;
  /** Replaces exactly that object, or creates it. False when another one is there now. */
  write(publication: Publication, replaces: Current | undefined): Promise<boolean>;
  log(level: 'info' | 'error', message: string, fields: Record<string, unknown>): void;
}

const ATTEMPTS = 5;
const say = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

/** The last version wins, in whatever order and as many times as the events arrive. */
async function put(ports: Ports, publication: Publication): Promise<boolean> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const now = await ports.current(publication.key);
    if (now !== undefined && now.version >= publication.version) return false;
    if (await ports.write(publication, now)) return true;
  }
  throw new Error('Someone else kept changing the object');
}

export async function publishChanges(
  ports: Ports,
  records: readonly DynamoDBRecord[],
): Promise<DynamoDBBatchResponse> {
  let written = 0;
  for (const record of records) {
    // The table is append-only. A record changed or deleted by hand decides nothing here, and the
    // audit Lambda raises the alarm.
    if (record.eventName !== 'INSERT') continue;
    let publication: Publication | undefined;
    try {
      publication = publicationOf(eventOf(record.dynamodb?.NewImage));
    } catch (error) {
      // Trying again would give the same, and hold back the revocations that come after it.
      // Not published, it does not suppress anything. An alarm watches this message.
      ports.log('error', 'exception not published', {
        requestId: record.dynamodb?.Keys?.['requestId']?.S,
        error: error instanceof Error ? error.name : 'unknown',
      });
      continue;
    }
    if (publication === undefined) continue;
    try {
      if (await put(ports, publication)) written += 1;
    } catch (error) {
      ports.log('error', 'registry not updated', { eventId: record.eventID, error: say(error) });
      // Lambda tries again from this record on. An empty id makes it retry the whole batch.
      return { batchItemFailures: [{ itemIdentifier: record.dynamodb?.SequenceNumber ?? '' }] };
    }
  }
  ports.log('info', 'registry updated', { written });
  return { batchItemFailures: [] };
}
