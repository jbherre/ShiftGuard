// Lambda entry point: function URL events (only CloudFront may call it) -> handleRequest.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyStructuredResultV2, LambdaFunctionURLEvent } from 'aws-lambda';
import { createRemoteJWKSet } from 'jose';
import { handleRequest, type AppDeps, type Store } from './app.js';
import { completeLogin } from './auth/oidc.js';
import type { Session } from './auth/session.js';
import { portalConfigSchema } from './config.js';
import { parseCookies } from './http.js';
import type { FindingRow, PipelineRow, ScanRow } from './queries.js';

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`Missing environment variable ${name}`);
  return value;
}

const SESSIONS = env('SESSIONS_TABLE');
const PIPELINES = env('PIPELINES_TABLE');
const SCANS = env('SCANS_TABLE');
const FINDINGS = env('FINDINGS_TABLE');
const CONFIG_PARAMETER = env('CONFIG_PARAMETER');

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ssm = new SSMClient({});

interface Page {
  Items?: Record<string, unknown>[] | undefined;
  LastEvaluatedKey?: Record<string, unknown> | undefined;
}

async function all<T>(page: (start?: Record<string, unknown>) => Promise<Page>): Promise<T[]> {
  const items: unknown[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const out = await page(start);
    items.push(...(out.Items ?? []));
    start = out.LastEvaluatedKey;
  } while (start !== undefined);
  return items as T[];
}

const store: Store = {
  async getSession(id) {
    const out = await db.send(
      new GetCommand({ TableName: SESSIONS, Key: { id }, ConsistentRead: true }),
    );
    return out.Item as Session | undefined;
  },
  async putSession(session) {
    await db.send(new PutCommand({ TableName: SESSIONS, Item: session }));
  },
  async touchSession(id, lastUsed) {
    try {
      await db.send(
        new UpdateCommand({
          TableName: SESSIONS,
          Key: { id },
          UpdateExpression: 'SET lastUsed = :now',
          ConditionExpression: 'attribute_exists(id)',
          ExpressionAttributeValues: { ':now': lastUsed },
        }),
      );
    } catch (error) {
      if (!(error instanceof Error && error.name === 'ConditionalCheckFailedException'))
        throw error;
    }
  },
  async setDataSource(id, source) {
    await db.send(
      new UpdateCommand({
        TableName: SESSIONS,
        Key: { id },
        UpdateExpression: 'SET dataSource = :source',
        // Not after a sign-out in another tab: it would create a session again.
        ConditionExpression: 'attribute_exists(id)',
        ExpressionAttributeValues: { ':source': source },
      }),
    );
  },
  async deleteSession(id) {
    await db.send(new DeleteCommand({ TableName: SESSIONS, Key: { id } }));
  },
  listPipelines: () =>
    all<PipelineRow>((start) =>
      db.send(
        new ScanCommand({
          TableName: PIPELINES,
          ...(start === undefined ? {} : { ExclusiveStartKey: start }),
        }),
      ),
    ),
  async listScans(pipeline, limit) {
    const out = await db.send(
      new QueryCommand({
        TableName: SCANS,
        KeyConditionExpression: 'pipeline = :p',
        ExpressionAttributeValues: { ':p': pipeline },
        ScanIndexForward: false,
        Limit: limit,
      }),
    );
    return (out.Items ?? []) as ScanRow[];
  },
  listFindings: (pipeline) =>
    all<FindingRow>((start) =>
      db.send(
        new QueryCommand({
          TableName: FINDINGS,
          KeyConditionExpression: 'pipeline = :p',
          ExpressionAttributeValues: { ':p': pipeline },
          ...(start === undefined ? {} : { ExclusiveStartKey: start }),
        }),
      ),
    ),
  async getFinding(pipeline, fingerprint) {
    const out = await db.send(
      new GetCommand({ TableName: FINDINGS, Key: { pipeline, fingerprint } }),
    );
    return out.Item as FindingRow | undefined;
  },
};

async function connect(): Promise<AppDeps> {
  const out = await ssm.send(new GetParameterCommand({ Name: CONFIG_PARAMETER }));
  const config = portalConfigSchema.parse(JSON.parse(out.Parameter?.Value ?? ''));
  const keys = createRemoteJWKSet(new URL(`${config.issuer}/.well-known/jwks.json`));
  return {
    config,
    store,
    login: (attempt, code) => completeLogin(config, attempt, code, keys),
    now: () => new Date(),
    log: (message, fields = {}) => {
      console.log(JSON.stringify({ message, ...fields }));
    },
  };
}

let deps: Promise<AppDeps> | undefined;

export async function handler(
  event: LambdaFunctionURLEvent,
): Promise<APIGatewayProxyStructuredResultV2> {
  // A failed start is retried by the next request instead of being cached.
  deps ??= connect().catch((error: unknown) => {
    deps = undefined;
    throw error;
  });
  const response = await handleRequest(await deps, {
    method: event.requestContext.http.method,
    path: event.rawPath,
    query: new URLSearchParams(event.rawQueryString),
    headers: event.headers,
    cookies: parseCookies(event.cookies ?? []),
  });
  return {
    statusCode: response.status,
    headers: response.headers,
    ...(response.cookies === undefined ? {} : { cookies: response.cookies }),
    ...(response.body === undefined ? {} : { body: response.body }),
  };
}
