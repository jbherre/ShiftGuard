// One change of the audit table -> the object that keeps it in S3.
import type { AttributeValue } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import type { DynamoDBRecord } from 'aws-lambda';

export type Operation = 'INSERT' | 'MODIFY' | 'REMOVE';

export interface AuditEntry {
  operation: Operation;
  requestId: string;
  seq: string;
  key: string;
  body: string;
}

type Image = NonNullable<DynamoDBRecord['dynamodb']>['NewImage'];

// Numbers a double cannot hold stay as text: the copy must say exactly what the table said.
function exactNumber(value: string): number | string {
  const n = Number(value);
  return String(n) === value ? n : value;
}

function plain(image: Image): Record<string, unknown> | undefined {
  if (image === undefined) return undefined;
  // Same wire format; only the type names differ (binary values arrive as base64 text).
  return unmarshall(image as Record<string, AttributeValue>, { wrapNumbers: exactNumber });
}

export function toEntry(record: DynamoDBRecord): AuditEntry {
  const { eventID, eventName: operation, dynamodb } = record;
  const requestId = dynamodb?.Keys?.['requestId']?.S;
  const seq = dynamodb?.Keys?.['seq']?.N;
  if (!dynamodb || !eventID || !operation || !requestId || seq === undefined) {
    throw new Error('Not a change of the audit table');
  }
  const seconds = dynamodb.ApproximateCreationDateTime;
  return {
    operation,
    requestId,
    seq,
    // Encoded so that no id can reach the folder of another request.
    key: `requests/${encodeURIComponent(requestId)}/${seq.padStart(6, '0')}-${eventID}.json`,
    body: JSON.stringify(
      {
        operation,
        at: seconds === undefined ? null : new Date(seconds * 1000).toISOString(),
        old: plain(dynamodb.OldImage),
        new: plain(dynamodb.NewImage),
      },
      // JSON.stringify would write DynamoDB sets as {}.
      (_name, value: unknown) => (value instanceof Set ? [...value] : value),
    ),
  };
}
