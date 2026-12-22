// The only way out of the page: same-origin /api with the session cookie the browser holds. This
// code never sees a token. Types come from the API itself, so both sides cannot drift apart.
import {
  QueryClient,
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
} from '@tanstack/react-query';
import type {
  ConnectedPipeline,
  FindingDetail,
  FindingsPage,
  Overview,
  PipelineDetail,
  PipelineRow,
  RepositoryDetail,
  RepositorySummary,
} from '@shiftguard/api/types';
import type { Role } from '@shiftguard/core/roles';
import type { Filters } from '@shiftguard/design';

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
  constructor(readonly status: number) {
    super(`The API answered ${String(status)}`);
  }
}

/** Replaced when building: the portal does not carry the demo, nor the demo a way to the API. */
export const DEMO = import.meta.env.MODE === 'demo';

async function request<T>(
  path: string,
  { headers, ...init }: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> } = {},
): Promise<T> {
  if (DEMO) {
    const { answer } = await import('./demo.js');
    const { status, body } = await answer(path);
    if (status !== 200) throw new ApiError(status);
    return body as T;
  }
  const response = await fetch(path, {
    ...init,
    headers: { accept: 'application/json', ...headers },
    credentials: 'same-origin',
    redirect: 'error',
  });
  if (!response.ok) {
    // Not read, it would keep its connection open.
    await response.body?.cancel();
    throw new ApiError(response.status);
  }
  return (await response.json()) as T;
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
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'error') return;
    const error: unknown = event.action.error;
    if (error instanceof ApiError && error.status === 401) {
      client.setQueryData(meQuery.queryKey, null);
    }
  });
  return client;
}
