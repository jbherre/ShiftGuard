// Azure DevOps over REST, with the session of the signed-in person. Scopes: vso.build (reports),
// vso.code_write (files, pull requests, votes, branch policies) and vso.project (teams).
import { z } from 'zod';
import { CONFIG_BRANCH, CONFIG_REPOSITORY } from '@shiftguard/core/governance';
import {
  AdoError,
  BranchMoved,
  MAX_PULLS,
  type Backend,
  type Person,
  type Policy,
  type Pull,
  type PullNote,
  type Runs,
} from './ports.js';

const API = '7.1';
const TIMEOUT_MS = 30_000;
const PAGE = 100;
const EMPTY = '0'.repeat(40);

const person = z
  .object({ id: z.string(), displayName: z.string().optional() })
  .transform((p): Person => ({ id: p.id, name: p.displayName ?? p.id }));
const list = <T extends z.ZodType>(item: T) => z.object({ value: z.array(item) });
const commit = z.object({ commitId: z.string() });

const pullSchema = z
  .object({
    pullRequestId: z.number().int(),
    status: z.string(),
    title: z.string().default(''),
    createdBy: person,
    creationDate: z.string(),
    closedDate: z.string().optional(),
    sourceRefName: z.string(),
    lastMergeSourceCommit: commit.optional(),
    completionOptions: z.object({ bypassPolicy: z.boolean().optional() }).nullish(),
    reviewers: z
      .array(
        z.object({
          id: z.string(),
          displayName: z.string().default(''),
          vote: z.number(),
          isContainer: z.boolean().optional(),
          votedFor: z.array(z.object({ id: z.string() })).nullish(),
        }),
      )
      .default([]),
  })
  .transform((p): Pull => ({
    id: p.pullRequestId,
    title: p.title,
    status: p.status === 'completed' || p.status === 'abandoned' ? p.status : 'active',
    createdBy: p.createdBy,
    createdAt: p.creationDate,
    ...(p.closedDate === undefined ? {} : { closedAt: p.closedDate }),
    branch: p.sourceRefName,
    commit: p.lastMergeSourceCommit?.commitId ?? '',
    bypassed: p.completionOptions?.bypassPolicy === true,
    // A team "votes" when one of its people does: only people count.
    votes: p.reviewers
      .filter((r) => r.isContainer !== true)
      .map((r) => ({
        id: r.id,
        name: r.displayName,
        vote: r.vote,
        votedFor: (r.votedFor ?? []).map((v) => v.id),
      })),
  }));

const property = z.object({ $value: z.unknown() });
const threadSchema = z.object({
  publishedDate: z.string(),
  isDeleted: z.boolean().optional(),
  properties: z.record(z.string(), z.unknown()).nullish(),
  identities: z.record(z.string(), person).nullish(),
  comments: z
    .array(
      z.object({
        author: person,
        content: z.string().optional(),
        publishedDate: z.string(),
        commentType: z.string().optional(),
        isDeleted: z.boolean().optional(),
      }),
    )
    .default([]),
});

/** Azure DevOps writes votes and pushes as threads of its own; anything unknown is left out. */
export function notesOf(thread: z.infer<typeof threadSchema>): PullNote[] {
  if (thread.isDeleted === true) return [];
  // Anyone can write a thread with these properties, but not in the name of the system.
  const system =
    thread.comments.length > 0 && thread.comments.every((c) => c.commentType === 'system');
  const value = (name: string) => {
    const found = property.safeParse(thread.properties?.[name]);
    return found.success ? String(found.data.$value) : undefined;
  };
  const who = (name: string) =>
    thread.identities?.[value(name) ?? ''] ?? thread.comments[0]?.author;
  const at = thread.publishedDate;
  const type = value('CodeReviewThreadType');
  if (type !== undefined && !system) return [];
  switch (type) {
    case 'VoteUpdate': {
      const by = who('CodeReviewVotedByIdentity');
      const vote = Number(value('CodeReviewVoteResult'));
      return by === undefined || Number.isNaN(vote) ? [] : [{ kind: 'vote', at, by, vote }];
    }
    case 'RefUpdate': {
      const by = who('CodeReviewRefUpdatedByIdentity');
      return by === undefined ? [] : [{ kind: 'push', at, by }];
    }
    case undefined:
      return thread.comments
        .filter((c) => c.commentType !== 'system' && c.isDeleted !== true)
        .map((c) => ({
          kind: 'comment',
          at: c.publishedDate,
          by: c.author,
          text: c.content ?? '',
        }));
    default:
      return [];
  }
}

const policySchema = z
  .object({
    isEnabled: z.boolean(),
    isBlocking: z.boolean(),
    isDeleted: z.boolean().optional(),
    type: z.object({ id: z.string() }),
    settings: z.looseObject({
      scope: z
        .array(
          z.object({
            repositoryId: z.string().nullish(),
            refName: z.string().nullish(),
            matchKind: z.string().optional(),
          }),
        )
        .nullish()
        .transform((scope) => scope ?? []),
    }),
  })
  .transform(({ type, isDeleted, ...p }) => ({ ...p, type: type.id, gone: isDeleted === true }));

export interface RestOptions {
  /** https://dev.azure.com/organization/ */
  baseUrl: string;
  organization: string;
  project: { id: string; name: string };
  token: () => Promise<string>;
  runs: () => Promise<Runs>;
  fetchFn?: typeof fetch;
}

/** Only Azure DevOps Services over https: the token of the person goes in every request. */
export function trustedBase(url: string): URL {
  const base = new URL(url.endsWith('/') ? url : `${url}/`);
  const { protocol, hostname } = base;
  const known = hostname === 'dev.azure.com' || hostname.endsWith('.visualstudio.com');
  if (protocol !== 'https:' || !known) throw new Error('This is not Azure DevOps Services');
  return base;
}

export function restBackend(options: RestOptions): Backend {
  const base = trustedBase(options.baseUrl);
  const { organization, project, fetchFn = fetch.bind(globalThis) } = options;
  const inProject = `${encodeURIComponent(project.id)}/_apis`;
  const git = `${inProject}/git/repositories`;
  let known: string | undefined;

  async function call<T>(
    action: string,
    schema: z.ZodType<T>,
    path: string,
    init: { method?: string; query?: Record<string, string>; body?: unknown; api?: string } = {},
  ): Promise<T> {
    const url = new URL(path, base);
    // Whatever an id contains, the token stays in this organization.
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
      throw new Error('Refused an address outside the organization');
    }
    for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
    url.searchParams.set('api-version', init.api ?? API);
    const response = await fetchFn(url, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${await options.token()}`,
        Accept: 'application/json',
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        // Otherwise an expired session answers with a sign-in page.
        'X-TFS-FedAuthRedirect': 'Suppress',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    if (!response.ok) throw new AdoError(response.status, action);
    const parsed = schema.safeParse(await response.json());
    if (!parsed.success) throw new Error(`${action}: Azure DevOps answered something unexpected`);
    return parsed.data;
  }
  const ignored = z.unknown();

  const repository = async (): Promise<string | undefined> => {
    if (known !== undefined) return known;
    try {
      const found = await call(
        'Reading the repository',
        z.object({ id: z.string() }),
        `${git}/${CONFIG_REPOSITORY}`,
      );
      known = found.id;
      return known;
    } catch (error) {
      if (error instanceof AdoError && error.status === 404) return undefined;
      throw error;
    }
  };
  const repo = async (path: string): Promise<string> => {
    const id = await repository();
    if (id === undefined) throw new AdoError(404, 'Reading the repository');
    return `${git}/${encodeURIComponent(id)}/${path}`;
  };
  const pullPath = (id: number, rest = '') => repo(`pullrequests/${String(id)}${rest}`);
  const me = async () =>
    (
      await call(
        'Reading who you are',
        z.object({
          authenticatedUser: z.object({
            id: z.string(),
            providerDisplayName: z.string().optional(),
            customDisplayName: z.string().optional(),
          }),
        }),
        '_apis/connectionData',
        { api: '7.1-preview' },
      )
    ).authenticatedUser;
  const whoami = async (): Promise<Person> => {
    const user = await me();
    return { id: user.id, name: user.customDisplayName ?? user.providerDisplayName ?? user.id };
  };
  const projectPath = `_apis/projects/${encodeURIComponent(project.id)}/teams`;
  const names = encodeURIComponent(project.name);

  const backend: Backend = {
    organization,
    project: project.name,
    reposUrl: new URL(`${names}/_git`, base).href,
    pullUrl: (id) =>
      new URL(`${names}/_git/${CONFIG_REPOSITORY}/pullrequest/${String(id)}`, base).href,
    me: whoami,
    repository,
    async branches() {
      const { value } = await call(
        'Listing branches',
        list(z.object({ name: z.string(), objectId: z.string() })),
        await repo('refs'),
        { query: { filter: 'heads/', $top: '1000' } },
      );
      return new Map(value.map((r) => [r.name, r.objectId]));
    },
    async files(version) {
      const { value } = await call(
        'Listing files',
        list(
          z.object({ path: z.string(), objectId: z.string(), isFolder: z.boolean().optional() }),
        ),
        await repo('items'),
        {
          query: {
            recursionLevel: 'full',
            'versionDescriptor.version': version,
            'versionDescriptor.versionType': 'commit',
          },
        },
      );
      return value.filter((f) => f.isFolder !== true);
    },
    async read(path, version) {
      const { content } = await call(
        'Reading a file',
        z.object({ content: z.string().max(100_000) }),
        await repo('items'),
        {
          query: {
            path,
            includeContent: 'true',
            $format: 'json',
            'versionDescriptor.version': version,
            'versionDescriptor.versionType': 'commit',
          },
        },
      );
      return content;
    },
    async changes(commit, main) {
      const { changes } = await call(
        'Comparing with the main branch',
        z.object({
          // With more, it is not one request anyway.
          changes: z.array(
            z.object({
              changeType: z.string(),
              item: z.object({
                path: z.string(),
                isFolder: z.boolean().optional(),
                gitObjectType: z.string().optional(),
              }),
            }),
          ),
        }),
        await repo('diffs/commits'),
        {
          query: {
            baseVersion: main,
            baseVersionType: 'commit',
            targetVersion: commit,
            targetVersionType: 'commit',
            diffCommonCommit: 'true',
            $top: '100',
          },
        },
      );
      return changes
        .filter(({ item }) => item.isFolder !== true && item.gitObjectType !== 'tree')
        .map(({ item, changeType }) => ({ path: item.path, type: changeType }));
    },
    async pulls() {
      const all: Pull[] = [];
      for (let skip = 0; skip < MAX_PULLS; skip += PAGE) {
        const { value } = await call(
          'Listing pull requests',
          list(pullSchema),
          await repo('pullrequests'),
          {
            query: {
              'searchCriteria.status': 'all',
              'searchCriteria.targetRefName': CONFIG_BRANCH,
              $top: String(PAGE),
              $skip: String(skip),
            },
          },
        );
        all.push(...value);
        if (value.length < PAGE) break;
      }
      return all;
    },
    pull: async (id) => call('Reading the pull request', pullSchema, await pullPath(id)),
    async notes(id) {
      const { value } = await call(
        'Reading the comments',
        list(threadSchema),
        await pullPath(id, '/threads'),
      );
      return value.flatMap(notesOf).sort((a, b) => a.at.localeCompare(b.at));
    },
    async push({ branch, base: from, message, changes }) {
      try {
        await call('Saving the file', ignored, await repo('pushes'), {
          method: 'POST',
          body: {
            refUpdates: [{ name: branch, oldObjectId: from ?? EMPTY }],
            commits: [
              {
                comment: message,
                changes: changes.map((c) => ({
                  changeType: c.type,
                  item: { path: c.path },
                  ...(c.content === undefined
                    ? {}
                    : { newContent: { content: c.content, contentType: 'rawtext' } }),
                })),
              },
            ],
          },
        });
      } catch (error) {
        // The code for "someone was faster" is not documented: the branch itself tells.
        if (!(error instanceof AdoError) || ![400, 409].includes(error.status)) throw error;
        const now = (await backend.branches()).get(branch);
        if (now === undefined || now === from) throw error;
        throw new BranchMoved(branch);
      }
    },
    async openPull({ branch, title, description }) {
      const { pullRequestId } = await call(
        'Opening the pull request',
        z.object({ pullRequestId: z.number().int() }),
        await repo('pullrequests'),
        {
          method: 'POST',
          body: { sourceRefName: branch, targetRefName: CONFIG_BRANCH, title, description },
        },
      );
      const { id } = await whoami();
      // The request is already open: without this, someone completes it by hand.
      await call('Setting auto-complete', ignored, await pullPath(pullRequestId), {
        method: 'PATCH',
        body: {
          autoCompleteSetBy: { id },
          completionOptions: { mergeStrategy: 'squash', deleteSourceBranch: true },
        },
      }).catch(() => undefined);
      return pullRequestId;
    },
    async vote(id, vote) {
      const user = await whoami();
      const path = await pullPath(id, `/reviewers/${encodeURIComponent(user.id)}`);
      await call('Voting', ignored, path, { method: 'PUT', body: { id: user.id, vote } });
    },
    async comment(id, content) {
      await call('Writing the comment', ignored, await pullPath(id, '/threads'), {
        method: 'POST',
        body: {
          comments: [{ parentCommentId: 0, content, commentType: 'text' }],
          status: 'closed',
        },
      });
    },
    async abandon(id) {
      await call('Abandoning the pull request', ignored, await pullPath(id), {
        method: 'PATCH',
        body: { status: 'abandoned' },
      });
    },
    async teams() {
      const { value } = await call(
        'Listing teams',
        list(z.object({ id: z.string(), name: z.string() })),
        projectPath,
        { query: { $top: '500' } },
      );
      return value.map(({ id, name }) => ({ id, name }));
    },
    async members(team) {
      const { value } = await call(
        'Listing the people of a team',
        list(z.object({ identity: person })),
        `${projectPath}/${encodeURIComponent(team)}/members`,
        { query: { $top: '500' } },
      );
      return value.map((m) => m.identity);
    },
    async myTeams() {
      const { value } = await call(
        'Listing your teams',
        list(z.object({ id: z.string() })),
        projectPath,
        {
          query: { $mine: 'true', $top: '500' },
        },
      );
      return value.map((t) => t.id);
    },
    async policies(): Promise<Policy[]> {
      const { value } = await call(
        'Reading the branch policies',
        list(policySchema),
        `${inProject}/policy/configurations`,
        { query: { $top: '1000' } },
      );
      return value
        .filter((p) => !p.gone)
        .map(({ type, isEnabled, isBlocking, settings }) => ({
          type,
          isEnabled,
          isBlocking,
          settings,
        }));
    },
    async createPolicy({ type, ...policy }) {
      await call('Creating a branch policy', ignored, `${inProject}/policy/configurations`, {
        method: 'POST',
        body: { ...policy, type: { id: type } },
      });
    },
    runs: options.runs,
  };
  return backend;
}
