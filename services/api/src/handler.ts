// Lambda entry point: function URL events (only CloudFront may call it) -> handleRequest.
import { DynamoDBClient, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyStructuredResultV2, LambdaFunctionURLEvent } from 'aws-lambda';
import { createRemoteJWKSet } from 'jose';
import { handleRequest, type AppDeps, type Store } from './app.js';
import { completeLogin } from './auth/oidc.js';
import type { Session } from './auth/session.js';
import { portalConfigSchema } from './config.js';
import { parseCookies } from './http.js';
import type { ExceptionRequest, RequestEvent } from '@shiftguard/core/requests';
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
const REQUESTS = env('REQUESTS_TABLE');
const AUDIT = env('AUDIT_TABLE');
const CONFIG_PARAMETER = env('CONFIG_PARAMETER');

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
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
      // Approvals depend on its severity, which a scan may have just changed.
      new GetCommand({
        TableName: FINDINGS,
        Key: { pipeline, fingerprint },
        ConsistentRead: true,
      }),
    );
    return out.Item as FindingRow | undefined;
  },
  listRequests: () =>
    all<ExceptionRequest>((start) =>
      db.send(
        new ScanCommand({
          TableName: REQUESTS,
          // The same table keeps the counters and the last request over each finding.
          FilterExpression: '#kind = :k',
          ExpressionAttributeNames: { '#kind': 'kind' },
          ExpressionAttributeValues: { ':k': 'exception' },
          ConsistentRead: true,
          ...(start === undefined ? {} : { ExclusiveStartKey: start }),
        }),
      ),
    ),
  getRequest: (id) => getRequestItem(id),
  async lastRequest(repository, fingerprint) {
    const out = await db.send(
      new GetCommand({
        TableName: REQUESTS,
        Key: { id: lastKey(repository, fingerprint) },
        ConsistentRead: true,
      }),
    );
    const id: unknown = out.Item?.['request'];
    return typeof id === 'string' ? getRequestItem(id) : undefined;
  },
  async nextNumber(year) {
    const out = await db.send(
      new UpdateCommand({
        TableName: REQUESTS,
        Key: { id: `counter#${String(year)}` },
        UpdateExpression: 'ADD lastNumber :one',
        ExpressionAttributeValues: { ':one': 1 },
        ReturnValues: 'UPDATED_NEW',
      }),
    );
    return Number(out.Attributes?.['lastNumber']);
  },
  async saveChange({ request, event }, previous) {
    const isNew = request.version === 1;
    const { repository, fingerprint } = request.target;
    try {
      await db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: REQUESTS,
                Item: request,
                ...(isNew
                  ? { ConditionExpression: 'attribute_not_exists(id)' }
                  : {
                      ConditionExpression: '#version = :before',
                      ExpressionAttributeNames: { '#version': 'version' },
                      ExpressionAttributeValues: { ':before': request.version - 1 },
                    }),
              },
            },
            {
              Put: {
                TableName: AUDIT,
                Item: event,
                ConditionExpression: 'attribute_not_exists(requestId)',
              },
            },
            ...(isNew
              ? [
                  {
                    Put: {
                      TableName: REQUESTS,
                      Item: { id: lastKey(repository, fingerprint), request: request.id },
                      ...(previous === undefined
                        ? { ConditionExpression: 'attribute_not_exists(id)' }
                        : {
                            ConditionExpression: '#request = :previous',
                            ExpressionAttributeNames: { '#request': 'request' },
                            ExpressionAttributeValues: { ':previous': previous },
                          }),
                    },
                  },
                ]
              : []),
          ],
        }),
      );
      return true;
    } catch (error) {
      // Conflict: another transaction on the same request at the same moment.
      if (
        error instanceof TransactionCanceledException &&
        error.CancellationReasons?.some(
          (r) => r.Code === 'ConditionalCheckFailed' || r.Code === 'TransactionConflict',
        ) === true
      ) {
        return false;
      }
      throw error;
    }
  },
  listEvents: (id) =>
    all<RequestEvent>((start) =>
      db.send(
        new QueryCommand({
          TableName: AUDIT,
          KeyConditionExpression: 'requestId = :r',
          ExpressionAttributeValues: { ':r': id },
          ConsistentRead: true,
          ...(start === undefined ? {} : { ExclusiveStartKey: start }),
        }),
      ),
    ),
  async latestEvents(limit) {
    const out = await db.send(
      new QueryCommand({
        TableName: AUDIT,
        IndexName: 'by-date',
        KeyConditionExpression: '#kind = :k',
        ExpressionAttributeNames: { '#kind': 'kind' },
        ExpressionAttributeValues: { ':k': 'exception' },
        ScanIndexForward: false,
        Limit: limit,
      }),
    );
    return (out.Items ?? []) as RequestEvent[];
  },
};

const lastKey = (repository: string, fingerprint: string) => `last#${repository}#${fingerprint}`;

async function getRequestItem(id: string): Promise<ExceptionRequest | undefined> {
  const out = await db.send(
    new GetCommand({ TableName: REQUESTS, Key: { id }, ConsistentRead: true }),
  );
  return out.Item as ExceptionRequest | undefined;
}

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
    ...(event.body === undefined
      ? {}
      : {
          body: event.isBase64Encoded
            ? Buffer.from(event.body, 'base64').toString('utf8')
            : event.body,
        }),
  });
  return {
    statusCode: response.status,
    headers: response.headers,
    ...(response.cookies === undefined ? {} : { cookies: response.cookies }),
    ...(response.body === undefined ? {} : { body: response.body }),
  };
}
