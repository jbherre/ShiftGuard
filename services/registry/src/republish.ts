// Run by hand by an administrator (docs/AWS.md): publishes again from the audit table. The stream
// only remembers one day, so this is for what was approved before the Lambda existed and for what
// it could not write. Running it twice changes nothing: the last version always wins.
import { DynamoDBClient, paginateScan } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import type { DynamoDBRecord } from 'aws-lambda';
import { publishChanges } from './publish.js';
import { portsOf } from './s3.js';

const bucket = process.env['REPORTS_BUCKET'];
if (!bucket) throw new Error('Missing environment variable REPORTS_BUCKET');
const ports = portsOf(new S3Client({}), bucket);
const TableName = process.env['AUDIT_TABLE'] ?? 'shiftguard-audit';

for await (const { Items = [] } of paginateScan(
  { client: new DynamoDBClient({}) },
  { TableName, ConsistentRead: true },
)) {
  const records = Items.map(
    (NewImage) =>
      ({
        eventName: 'INSERT',
        dynamodb: { NewImage, Keys: { requestId: NewImage['requestId'] } },
      }) as DynamoDBRecord,
  );
  const { batchItemFailures } = await publishChanges(ports, records);
  if (batchItemFailures.length > 0) {
    console.error('Stopped: the reason is above. It can be run again.');
    process.exit(1);
  }
}
