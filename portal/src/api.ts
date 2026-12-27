// The only way out of the page: same-origin /api with the session cookie the browser holds. This
// code never sees a token. Types come from the API itself, so both sides cannot drift apart.
import {
  QueryClient,
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
} from '@tanstack/react-query';
import type {
  AuditList,
  ConnectedPipeline,
  FindingDetail,
  FindingsPage,
  Overview,
  PipelineDetail,
  PipelineRow,
  RepositoryDetail,
  RepositorySummary,
  RequestDetail,
  RequestList,
  RequestOptions,
} from '@shiftguard/api/types';
import type { AcceptedRisk } from '@shiftguard/core/accepted-risk';
import type { Role } from '@shiftguard/core/roles';
import {
  requestProblem,
  type Decision,
  type Filters,
  type RequestDraft,
  type RequestProblem,
} from '@shiftguard/design';

export type { RequestDetail };

/** Administrators can look at invented repositories instead of the real ones. */
export type DataSource = 'real' | 'sample';

export interface Me {
  email: string;
  roles: Role[];
  csrf: string;
  expiresAt: number;
  data: DataSource;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** The rule that was broken, for the page to explain it. */
    readonly code?: string,
  ) {
    super(`The API answered ${String(status)}`);
  }
}

/** Replaced when building: the portal does not carry the demo, nor the demo a way to the API. */
export const DEMO = import.meta.env.MODE === 'demo';

interface Send {
  method?: 'POST';
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

/** Which rule a write broke, to say it in plain words. */
export const problemOf = (error: unknown): RequestProblem =>
  requestProblem(error instanceof ApiError ? error.code : undefined);

/** The sample of an administrator lives for one request: nothing is stored. The demo keeps it. */
export const isReadOnly = (me: Me): boolean => me.data === 'sample' && !DEMO;

/** Only in the demo: who the visitor is now. */
export async function become(role: Role): Promise<void> {
  if (DEMO) (await import('./demo.js')).become(role);
}

async function request<T>(path: string, { headers, ...init }: Send = {}): Promise<T> {
  if (DEMO) {
    const { answer } = await import('./demo.js');
    const { status, body } = await answer(path, init);
    if (status !== 200) throw new ApiError(status, errorCode(body));
    return body as T;
  }
  const response = await fetch(path, {
    ...init,
    headers: { accept: 'application/json', ...headers },
    credentials: 'same-origin',
    redirect: 'error',
  });
  if (!response.ok) {
    // Read either way: left open, it would keep its connection. It may be a page of CloudFront.
    const body: unknown = await response.json().catch(() => undefined);
    throw new ApiError(response.status, errorCode(body));
  }
  return (await response.json()) as T;
}

function errorCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('error' in body)) return undefined;
  return typeof body.error === 'string' ? body.error : undefined;
}

const get = <T>(path: string, query: Record<string, string>, signal: AbortSignal) => {
  const search = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== ''));
  return request<T>(search.size === 0 ? path : `${path}?${search.toString()}`, { signal });
};

/** null: nobody is signed in. Any other failure is an error, not a closed session. */
export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: async ({ signal }): Promise<Me | null> => {
    try {
      return await get<Me>('/api/auth/me', {}, signal);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  },
  staleTime: Infinity,
  // Another tab may have changed the data to see: a sample must never pass for the real thing.
  refetchOnWindowFocus: 'always',
});

export const overviewQuery = queryOptions({
  queryKey: ['overview'],
  queryFn: ({ signal }) => get<Overview>('/api/overview', {}, signal),
});

export const pipelinesQuery = queryOptions({
  queryKey: ['pipelines'],
  queryFn: ({ signal }) => get<{ items: PipelineRow[] }>('/api/pipelines', {}, signal),
  select: (data) => data.items,
});

export const repositoriesQuery = queryOptions({
  queryKey: ['repositories'],
  queryFn: ({ signal }) => get<{ items: RepositorySummary[] }>('/api/repositories', {}, signal),
  select: (data) => data.items,
});

export const repositoryQuery = (id: string) =>
  queryOptions({
    queryKey: ['repository', id],
    queryFn: ({ signal }) => get<RepositoryDetail>('/api/repository', { id }, signal),
  });

export const adminQuery = queryOptions({
  queryKey: ['admin'],
  queryFn: ({ signal }) => get<{ pipelines: ConnectedPipeline[] }>('/api/admin', {}, signal),
});

export const pipelineQuery = (pipeline: string) =>
  queryOptions({
    queryKey: ['pipeline', pipeline],
    queryFn: ({ signal }) => get<PipelineDetail>('/api/pipeline', { pipeline }, signal),
  });

export const findingQuery = (pipeline: string, fingerprint: string) =>
  queryOptions({
    queryKey: ['finding', pipeline, fingerprint],
    queryFn: ({ signal }) => get<FindingDetail>('/api/finding', { pipeline, fingerprint }, signal),
  });

const PAGE = { fix: 25, none: 50 } as const;

/** Where to look, on top of the filters of the person. */
export interface Scope {
  pipeline?: string;
  repository?: string;
}

function findingsParams(f: Filters, scope: Scope): Record<string, string> {
  return {
    q: f.q,
    severity: f.severity.join(','),
    tool: f.tool,
    repository: scope.repository ?? f.repository,
    pipeline: scope.pipeline ?? '',
    status: f.status === 'all' ? 'active,suppressed,fixed' : f.status,
    group: f.group,
  };
}

export const findingsQuery = (filters: Filters, scope: Scope = {}) =>
  infiniteQueryOptions({
    queryKey: ['findings', findingsParams(filters, scope)],
    queryFn: ({ signal, pageParam }) =>
      get<FindingsPage>(
        '/api/findings',
        {
          ...findingsParams(filters, scope),
          limit: String(PAGE[filters.group]),
          offset: String(pageParam),
        },
        signal,
      ),
    initialPageParam: 0,
    getNextPageParam: (last, _pages, offset) => {
      const next = offset + PAGE[filters.group];
      return next < ('groups' in last ? last.totalGroups : last.total) ? next : undefined;
    },
    // Filtering keeps the old rows until the new ones arrive, instead of flashing.
    placeholderData: keepPreviousData,
  });

export const searchQuery = (text: string) =>
  queryOptions({
    queryKey: ['search', text],
    queryFn: async ({ signal }) => {
      const page = await get<FindingsPage>('/api/findings', { q: text, limit: '6' }, signal);
      return 'items' in page ? page.items : [];
    },
    enabled: text.length >= 2,
    placeholderData: keepPreviousData,
  });

const PEOPLE_WAIT = { refetchOnWindowFocus: true, staleTime: 15_000 } as const;

export const requestsQuery = queryOptions({
  queryKey: ['requests'],
  queryFn: ({ signal }) => get<RequestList>('/api/requests', {}, signal),
  select: (data) => data.items,
  ...PEOPLE_WAIT,
});

export const acceptedRiskQuery = queryOptions({
  queryKey: ['requests', 'risk'],
  queryFn: ({ signal }) => get<AcceptedRisk>('/api/requests/risk', {}, signal),
  ...PEOPLE_WAIT,
});

export const requestQuery = (id: string) =>
  queryOptions({
    queryKey: ['request', id],
    queryFn: ({ signal }) => get<RequestDetail>('/api/request', { id }, signal),
    ...PEOPLE_WAIT,
  });

export const requestOptionsQuery = (pipeline: string, fingerprint: string) =>
  queryOptions({
    queryKey: ['request-options', pipeline, fingerprint],
    queryFn: ({ signal }) =>
      get<RequestOptions>('/api/request/options', { pipeline, fingerprint }, signal),
  });

export const auditQuery = queryOptions({
  queryKey: ['audit'],
  queryFn: ({ signal }) => get<AuditList>('/api/audit', {}, signal),
  ...PEOPLE_WAIT,
});

/** Everything that a change of a request makes old. */
export const refreshRequests = (client: QueryClient) =>
  Promise.all(
    ['requests', 'request', 'request-options', 'audit'].map((key) =>
      client.invalidateQueries({ queryKey: [key] }),
    ),
  );

/**
 * CloudFront signs each request to the Lambda function URL (origin access control), and Lambda
 * takes no unsigned body: without its SHA-256 in this header, the POST is rejected with a 403
 * before reaching the API. It must be the hash of the exact bytes that are sent.
 */
async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function write<T>(me: Me, path: string, value: unknown): Promise<T> {
  const body = JSON.stringify(value);
  if (DEMO) return request<T>(path, { method: 'POST', body });
  return request<T>(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': me.csrf,
      'x-amz-content-sha256': await sha256(body),
    },
    body,
  });
}

/** What a change leaves: the state may already be another one when the page asks again. */
export interface Saved {
  id: string;
  version: number;
  state: RequestDetail['events'][number]['to'];
}

export const createRequest = (
  me: Me,
  request: { pipeline: string; fingerprint: string; draft: RequestDraft },
) => write<Saved>(me, '/api/requests', request);

export const resubmitRequest = (
  me: Me,
  request: { id: string; version: number; draft: RequestDraft },
) => write<Saved>(me, '/api/request/resubmit', request);

export const decideRequest = (
  me: Me,
  decision: { id: string; version: number; action: Decision; comment?: string | undefined },
) => write<Saved>(me, '/api/request/decision', decision);

export async function signOut(me: Me): Promise<string> {
  const { location } = await request<{ location: string }>('/api/auth/logout', {
    method: 'POST',
    headers: { 'x-csrf-token': me.csrf },
  });
  return location;
}

export const setData = (me: Me, source: DataSource) =>
  request<{ data: DataSource }>(`/api/admin/data?source=${source}`, {
    method: 'POST',
    headers: { 'x-csrf-token': me.csrf },
  });

/** The API checks again that it is a path of this site before going back to it. */
export const loginUrl = (returnTo: string) =>
  `/api/auth/login?${new URLSearchParams({ returnTo }).toString()}`;

export function createQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
      },
    },
  });
  // The session can end while the page is open: any answer of 401 says so once, for the page.
  const check = (error: unknown) => {
    if (error instanceof ApiError && error.status === 401) {
      client.setQueryData(meQuery.queryKey, null);
    }
  };
  client.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'error') check(event.action.error);
  });
  client.getMutationCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'error') check(event.action.error);
  });
  return client;
}
