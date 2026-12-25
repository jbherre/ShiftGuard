// Lambda entry point: audit table stream -> publishChanges with the real S3 client.
import { S3Client } from '@aws-sdk/client-s3';
import type { DynamoDBBatchResponse, DynamoDBStreamEvent } from 'aws-lambda';
import { publishChanges } from './publish.js';
import { portsOf } from './s3.js';

const bucket = process.env['REPORTS_BUCKET'];
if (!bucket) throw new Error('Missing environment variable REPORTS_BUCKET');
const ports = portsOf(new S3Client({}), bucket);

export function handler(event: DynamoDBStreamEvent): Promise<DynamoDBBatchResponse> {
  return publishChanges(ports, event.Records);
}
