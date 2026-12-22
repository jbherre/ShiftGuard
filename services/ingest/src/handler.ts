// Lambda entry point: S3 "object created" events -> ingestReport with the real AWS clients.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  BatchImportFindingsCommand,
  BatchUpdateFindingsCommand,
  SecurityHubClient,
} from '@aws-sdk/client-securityhub';
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import type { Context, S3Event } from 'aws-lambda';
import { productArn, type AsffContext, type StoredFinding } from './asff.js';
import {
  chunks,
  ingestReport,
  type FailedImport,
  type IngestResult,
  type Ports,
} from './ingest.js';
import { decodeS3Key } from './key.js';

const s3 = new S3Client({});
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
const hub = new SecurityHubClient({});

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`Missing environment variable ${name}`);
  return value;
}

const SCANS_TABLE = env('SCANS_TABLE');
const FINDINGS_TABLE = env('FINDINGS_TABLE');
const PIPELINES_TABLE = env('PIPELINES_TABLE');
const REPORTS_BUCKET = env('REPORTS_BUCKET');

function log(message: string, fields: Record<string, unknown> = {}): void {
  // Structured logs; never the report body.
  console.log(JSON.stringify({ message, ...fields }));
}

function contextFrom(lambda: Context): AsffContext {
  // arn:<partition>:lambda:<region>:<account>:function:<name>
  const [, partition = 'aws', , region = '', accountId = ''] = lambda.invokedFunctionArn.split(':');
  return { partition, region, accountId };
}

function ports(ctx: AsffContext): Ports {
  const arn = productArn(ctx);
  return {
    async readObject(bucket, key, maxBytes) {
      const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if ((object.ContentLength ?? 0) > maxBytes) {
        object.Body?.transformToWebStream()
          .cancel()
          .catch(() => undefined);
        return ' '.repeat(maxBytes + 1); // parseReport rejects it as too large.
      }
      return (await object.Body?.transformToString('utf8')) ?? '';
    },
    async latestBuildId(pipeline) {
      const out = await db.send(
        new QueryCommand({
          TableName: SCANS_TABLE,
          KeyConditionExpression: 'pipeline = :p',
          ExpressionAttributeValues: { ':p': pipeline },
          ScanIndexForward: false,
          Limit: 1,
          ProjectionExpression: 'buildId',
        }),
      );
      const id: unknown = out.Items?.[0]?.['buildId'];
      return typeof id === 'number' ? id : undefined;
    },
    async putScan(scan) {
      await db.send(new PutCommand({ TableName: SCANS_TABLE, Item: scan }));
    },
    async putPipeline(record) {
      await db.send(new PutCommand({ TableName: PIPELINES_TABLE, Item: record }));
    },
    async listFindings(pipeline) {
      const items: StoredFinding[] = [];
      let start: Record<string, unknown> | undefined;
      do {
        const out = await db.send(
          new QueryCommand({
            TableName: FINDINGS_TABLE,
            KeyConditionExpression: 'pipeline = :p',
            ExpressionAttributeValues: { ':p': pipeline },
            ...(start === undefined ? {} : { ExclusiveStartKey: start }),
          }),
        );
        items.push(...((out.Items ?? []) as StoredFinding[]));
        start = out.LastEvaluatedKey;
      } while (start !== undefined);
      return items;
    },
    async putFindings(findings) {
      for (const batch of chunks(findings, 25)) {
        let requests: unknown[] = batch.map((Item) => ({ PutRequest: { Item } }));
        for (let attempt = 0; requests.length > 0; attempt += 1) {
          if (attempt === 5) throw new Error('DynamoDB kept returning unprocessed items');
          if (attempt > 0) await new Promise((r) => setTimeout(r, 100 * 2 ** attempt));
          const out = await db.send(
            new BatchWriteCommand({
              RequestItems: { [FINDINGS_TABLE]: requests as never },
            }),
          );
          requests = out.UnprocessedItems?.[FINDINGS_TABLE] ?? [];
        }
      }
    },
    async importFindings(findings) {
      const out = await hub.send(new BatchImportFindingsCommand({ Findings: findings }));
      return (out.FailedFindings ?? []).map((f): FailedImport => ({
        id: f.Id ?? '',
        code: f.ErrorCode ?? '',
        message: f.ErrorMessage ?? '',
      }));
    },
    async setWorkflow(ids, status, note) {
      const out = await hub.send(
        new BatchUpdateFindingsCommand({
          FindingIdentifiers: ids.map((Id) => ({ Id, ProductArn: arn })),
          Workflow: { Status: status },
          ...(note === undefined
            ? {}
            : { Note: { Text: note.slice(0, 512), UpdatedBy: 'shiftguard' } }),
        }),
      );
      return (out.UnprocessedFindings ?? []).map((f): FailedImport => ({
        id: f.FindingIdentifier?.Id ?? '',
        code: f.ErrorCode ?? '',
        message: f.ErrorMessage ?? '',
      }));
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log,
  };
}

export async function handler(event: S3Event, lambda: Context): Promise<IngestResult[]> {
  const ctx = contextFrom(lambda);
  const results: IngestResult[] = [];
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    // Only the bucket this function was deployed for, whatever the event says.
    if (bucket !== REPORTS_BUCKET) {
      log('event for another bucket ignored', { bucket });
      continue;
    }
    results.push(await ingestReport(ports(ctx), ctx, bucket, decodeS3Key(record.s3.object.key)));
  }
  return results;
}
