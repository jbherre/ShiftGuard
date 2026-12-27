// Lambda entry point: daily schedule -> sendNotices, every few minutes -> sendDecisions, with the real AWS clients.
import {
  CognitoIdentityProviderClient,
  paginateListUsersInGroup,
} from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  paginateScan,
} from '@aws-sdk/lib-dynamodb';
import type { ExceptionRequest } from '@shiftguard/core/requests';
import type { Approver } from './decisions.js';
import { sendDecisions, sendNotices, type Ports } from './send.js';

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`Missing environment variable ${name}`);
  return value;
}

const REQUESTS_TABLE = env('REQUESTS_TABLE');
const NOTICES_TABLE = env('NOTICES_TABLE');
const PORTAL_ORIGIN = env('PORTAL_ORIGIN');
const SENDER = env('SENDER');
const USER_POOL = env('USER_POOL');
/** After the exception ends, there is nothing left to repeat. */
const KEEP_MS = 30 * 86_400_000;

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ses = new SESv2Client({});
const cognito = new CognitoIdentityProviderClient({});

const ports: Ports = {
  async requests() {
    const found: ExceptionRequest[] = [];
    const pages = paginateScan(
      { client: db },
      {
        TableName: REQUESTS_TABLE,
        // The same table keeps the counters and the last request over each finding.
        FilterExpression: '#kind = :kind',
        ExpressionAttributeNames: { '#kind': 'kind' },
        ExpressionAttributeValues: { ':kind': 'exception' },
      },
    );
    for await (const page of pages) found.push(...((page.Items ?? []) as ExceptionRequest[]));
    return found;
  },
  async approvers() {
    const found = new Map<string, Approver>();
    for (const role of ['SecurityApprover', 'RiskOwner'] as const) {
      const pages = paginateListUsersInGroup(
        { client: cognito },
        { UserPoolId: USER_POOL, GroupName: role },
      );
      for await (const { Users } of pages) {
        for (const { Enabled, Attributes = [] } of Users ?? []) {
          const value = (name: string) => Attributes.find((a) => a.Name === name)?.Value;
          const [subject, email] = [value('sub'), value('email')];
          if (Enabled !== true || subject === undefined || email === undefined) continue;
          const roles = [...(found.get(subject)?.roles ?? []), role];
          found.set(subject, { subject, email, roles });
        }
      }
    }
    return [...found.values()];
  },
  async sent(keys) {
    const items = await Promise.all(
      keys.map((id) =>
        db.send(new GetCommand({ TableName: NOTICES_TABLE, Key: { id }, ConsistentRead: true })),
      ),
    );
    return new Set(keys.filter((_, i) => items[i]?.Item !== undefined));
  },
  async download(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
    return new Uint8Array(await response.arrayBuffer());
  },
  async remember(notices) {
    await Promise.all(
      notices.map(({ key, expires }) => {
        const expiresAt = Math.floor((Math.max(Date.parse(expires), Date.now()) + KEEP_MS) / 1000);
        return db.send(new PutCommand({ TableName: NOTICES_TABLE, Item: { id: key, expiresAt } }));
      }),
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

export const handler = (event?: { job?: string }): Promise<void> =>
  (event?.job === 'decisions' ? sendDecisions : sendNotices)(ports, PORTAL_ORIGIN, new Date());
