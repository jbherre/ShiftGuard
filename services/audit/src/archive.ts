import type { DynamoDBBatchResponse, DynamoDBRecord } from 'aws-lambda';
import { toEntry } from './entry.js';

export interface Ports {
  /** Creates the object. "exists" means that an earlier attempt already wrote it. */
  createObject(key: string, body: string): Promise<'created' | 'exists'>;
  log(level: 'info' | 'error', message: string, fields: Record<string, unknown>): void;
}

export async function archiveChanges(
  ports: Ports,
  records: readonly DynamoDBRecord[],
): Promise<DynamoDBBatchResponse> {
  let written = 0;
  for (const record of records) {
    try {
      const { operation, requestId, seq, key, body } = toEntry(record);
      // The table is append-only: any other change is tampering. Logged before writing, so
      // that a failing bucket does not hide it.
      if (operation !== 'INSERT') {
        ports.log('error', 'audit record changed', { operation, requestId, seq, key });
      }
      await ports.createObject(key, body);
      written += 1;
    } catch (error) {
      ports.log('error', 'audit record not archived', {
        eventId: record.eventID,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      });
      // Stops here to keep the order: Lambda retries from this record on. An empty id
      // makes it retry the whole batch.
      return {
        batchItemFailures: [{ itemIdentifier: record.dynamodb?.SequenceNumber ?? '' }],
      };
    }
  }
  ports.log('info', 'audit records archived', { written });
  return { batchItemFailures: [] };
}
