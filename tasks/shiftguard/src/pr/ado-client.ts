import type { PullRequestContext } from './context.js';
import type { PullRequestApi, PullRequestStatus, Thread, ThreadStatus } from './decorate.js';

const API_VERSION = '7.1';
const TIMEOUT_MS = 30_000;

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export class AdoApiError extends Error {
  constructor(
    readonly status: number,
    action: string,
  ) {
    super(`${action} returned HTTP ${String(status)}${hint(status)}`);
    this.name = 'AdoApiError';
  }
}

function hint(status: number): string {
  if (status === 401 || status === 403) {
    return ' (the build service needs "Contribute to pull requests" on this repository)';
  }
  return '';
}

/**
 * Azure Repos pull request REST client, authenticated with the job's own short-lived token
 * (System.AccessToken). Never logs the token or response bodies.
 */
export class AdoPullRequestApi implements PullRequestApi {
  private readonly base: string;

  constructor(
    private readonly context: PullRequestContext,
    private readonly token: string,
    private readonly fetchFn: Fetch = fetch,
  ) {
    const { collectionUri, projectId, repositoryId, pullRequestId } = context;
    this.base = `${collectionUri}${projectId}/_apis/git/repositories/${repositoryId}/pullRequests/${String(pullRequestId)}`;
  }

  async selfId(): Promise<string> {
    const data = await this.call<{ authenticatedUser?: { id?: string } }>(
      'GET',
      `${this.context.collectionUri}_apis/connectionData`,
      'Reading the pipeline identity',
      undefined,
      false,
    );
    const id = data.authenticatedUser?.id;
    if (id === undefined) throw new Error('Reading the pipeline identity returned no id');
    return id;
  }

  async listThreads(): Promise<Thread[]> {
    const data = await this.call<{ value?: Thread[] }>(
      'GET',
      `${this.base}/threads`,
      'Listing threads',
    );
    return data.value ?? [];
  }

  async createThread(content: string, status: ThreadStatus): Promise<void> {
    await this.call('POST', `${this.base}/threads`, 'Creating the summary thread', {
      comments: [{ parentCommentId: 0, content, commentType: 1 }],
      status,
    });
  }

  async updateComment(threadId: number, commentId: number, content: string): Promise<void> {
    await this.call(
      'PATCH',
      `${this.base}/threads/${String(threadId)}/comments/${String(commentId)}`,
      'Updating the summary comment',
      { content },
    );
  }

  async setThreadStatus(threadId: number, status: ThreadStatus): Promise<void> {
    await this.call(
      'PATCH',
      `${this.base}/threads/${String(threadId)}`,
      'Updating the thread status',
      {
        status,
      },
    );
  }

  async latestIterationId(): Promise<number | undefined> {
    const data = await this.call<{ value?: { id?: number }[] }>(
      'GET',
      `${this.base}/iterations`,
      'Listing iterations',
    );
    const ids = (data.value ?? [])
      .map((i) => i.id)
      .filter((id): id is number => typeof id === 'number');
    return ids.length === 0 ? undefined : Math.max(...ids);
  }

  async postStatus(status: PullRequestStatus): Promise<void> {
    await this.call('POST', `${this.base}/statuses`, 'Posting the status', status);
  }

  private async call<T = unknown>(
    method: string,
    url: string,
    action: string,
    body?: unknown,
    versioned = true,
  ): Promise<T> {
    const target = versioned ? `${url}?api-version=${API_VERSION}` : url;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/json',
    };
    const init: RequestInit = {
      method,
      headers,
      // Never follow a redirect with the token attached.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const response = await this.fetchFn(target, init);
    if (!response.ok) throw new AdoApiError(response.status, action);
    const text = await response.text();
    return (text === '' ? {} : JSON.parse(text)) as T;
  }
}
