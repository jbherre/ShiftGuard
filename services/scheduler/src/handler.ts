// Lambda entry point: daily schedule -> sendNotices with the real AWS clients.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  paginateScan,
} from '@aws-sdk/lib-dynamodb';
import type { ExceptionRequest } from '@shiftguard/core/requests';
import { sendNotices, type Ports } from './send.js';

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`Missing environment variable ${name}`);
  return value;
}

const REQUESTS_TABLE = env('REQUESTS_TABLE');
const NOTICES_TABLE = env('NOTICES_TABLE');
const PORTAL_ORIGIN = env('PORTAL_ORIGIN');
const SENDER = env('SENDER');
const KEEP_SECONDS = 30 * 86_400;

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ses = new SESv2Client({});

const ports: Ports = {
  async requests() {
    const found: ExceptionRequest[] = [];
    const pages = paginateScan(
      { client: db },
      {
        TableName: REQUESTS_TABLE,
        // The same table keeps the counters and the last request over each finding.
        FilterExpression: '#kind = :kind AND #state = :state',
        ExpressionAttributeNames: { '#kind': 'kind', '#state': 'state' },
        ExpressionAttributeValues: { ':kind': 'exception', ':state': 'approved' },
      },
    );
    for await (const page of pages) found.push(...((page.Items ?? []) as ExceptionRequest[]));
    return found;
  },
  async sent(keys) {
    const items = await Promise.all(
      keys.map((id) =>
        db.send(new GetCommand({ TableName: NOTICES_TABLE, Key: { id }, ConsistentRead: true })),
      ),
    );
    return new Set(keys.filter((_, i) => items[i]?.Item !== undefined));
  },
  async remember(keys) {
    const expiresAt = Math.floor(Date.now() / 1000) + KEEP_SECONDS;
    await Promise.all(
      keys.map((id) =>
        db.send(new PutCommand({ TableName: NOTICES_TABLE, Item: { id, expiresAt } })),
      ),
    );
  },
  async send(to, subject, body) {
    await ses.send(
      new SendEmailCommand({
        FromEmailAddress: SENDER,
        Destination: { ToAddresses: [to] },
        Content: {
          Simple: {
            Subject: { Data: subject, Charset: 'UTF-8' },
            Body: { Text: { Data: body, Charset: 'UTF-8' } },
          },
        },
      }),
    );
  },
  log(level, message, fields) {
    console[level](JSON.stringify({ message, ...fields }));
  },
};

export const handler = (): Promise<void> => sendNotices(ports, PORTAL_ORIGIN, new Date());
