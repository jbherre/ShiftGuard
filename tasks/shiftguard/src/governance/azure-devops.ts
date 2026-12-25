// The registry of exceptions kept in a repository of the same project (docs/adr/0013). The files
// say what was asked; who approved it is read from the pull request that brought each one, because
// only Azure DevOps can write a vote.
import { z } from 'zod';
import {
  CONFIG_BRANCH,
  CONFIG_FILE,
  CONFIG_REPOSITORY,
  REQUEST_BRANCHES,
  approversOf,
  isNamedAs,
  repositoryHash,
  governanceConfigSchema,
  parseRequestPath,
  parseRevocationPath,
  requestFileSchema,
  type GovernanceConfig,
  type PullFacts,
  type RegisteredException,
  type RequestPath,
} from '@shiftguard/core/governance';
import type { Fetch } from '../pr/ado-client.js';

const API_VERSION = '7.1';
const TIMEOUT_MS = 30_000;
const MAX_BYTES = 20 * 1024 * 1024;
/** Requests at the same time, and the most files one scan opens. */
const PARALLEL = 5;
const MAX_FILES = 300;
/** Waits before trying again when Azure DevOps is busy or does not answer. */
const RETRIES_MS = [1_000, 4_000];
const isTemporary = (status: number) => status === 429 || status >= 500;
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export interface RegistryLocation {
  /** https://dev.azure.com/org/ */
  collectionUri: string;
  projectId: string;
}

export interface Registry {
  config: GovernanceConfig;
  /** The approved exceptions over these findings, and what could not be trusted. */
  exceptionsFor(
    fingerprints: ReadonlySet<string>,
    repository: string,
  ): Promise<{ registered: RegisteredException[]; problems: string[] }>;
}

const NOT_A_SQUASH = 'it did not arrive through a pull request completed with a squash merge';

const list = <T extends z.ZodType>(item: T) => z.object({ value: z.array(item) });
const commitId = z.string().regex(/^[a-f0-9]{40}$/);
const refs = list(z.object({ name: z.string(), objectId: commitId }));
const items = list(z.object({ path: z.string(), isFolder: z.boolean().optional() }));
const content = z.object({ content: z.string() });
const commits = list(z.object({ commitId, committer: z.object({ date: z.iso.datetime() }) }));
const changes = z.object({
  changes: z.array(
    z.object({
      item: z.object({
        path: z.string(),
        isFolder: z.boolean().optional(),
        gitObjectType: z.string().optional(),
      }),
    }),
  ),
});
const byCommit = z.object({
  results: z.array(z.record(z.string(), z.array(z.object({ pullRequestId: z.number().int() })))),
});
const pull = z.object({
  status: z.string(),
  sourceRefName: z.string(),
  targetRefName: z.string(),
  createdBy: z.object({ id: z.string() }),
  lastMergeCommit: z.object({ commitId }).optional(),
  completionOptions: z.object({ bypassPolicy: z.boolean().optional() }).nullish(),
  reviewers: z.array(
    z.object({
      id: z.string(),
      displayName: z.string().optional(),
      vote: z.number(),
      isContainer: z.boolean().optional(),
      votedFor: z.array(z.object({ id: z.string() })).nullish(),
    }),
  ),
});

/** Reads the state of main once, so that every answer is about the same commit. */
export async function openRegistry(
  { collectionUri, projectId }: RegistryLocation,
  token: string,
  fetchFn: Fetch = fetch,
  wait: (ms: number) => Promise<unknown> = sleep,
): Promise<Registry> {
  const send = async (url: string, init: () => RequestInit): Promise<Response> => {
    for (const pause of RETRIES_MS) {
      // Everything here only reads, so asking again is safe.
      const response = await fetchFn(url, init()).catch(() => undefined);
      if (response !== undefined && !isTemporary(response.status)) return response;
      await wait(pause);
    }
    return fetchFn(url, init());
  };
  const base = `${collectionUri}${projectId}/_apis/git/repositories/${CONFIG_REPOSITORY}`;
  const call = async <T extends z.ZodType>(
    schema: T,
    path: string,
    query: Record<string, string>,
    body?: unknown,
  ): Promise<z.output<T>> => {
    const params = new URLSearchParams({ ...query, 'api-version': API_VERSION });
    const response = await send(`${base}${path}?${params.toString()}`, () => ({
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      // Never follow a redirect with the token attached.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }));
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}${hint(response.status)}`);
    const text = await response.text();
    if (text.length > MAX_BYTES) throw new Error('the answer is too large');
    const parsed = schema.safeParse(JSON.parse(text));
    if (!parsed.success) throw new Error('unexpected answer from Azure DevOps');
    return parsed.data;
  };

  const main = (await call(refs, '/refs', { filter: 'heads/main' })).value.find(
    (r) => r.name === CONFIG_BRANCH,
  );
  if (main === undefined) throw new Error('it has no main branch');
  const at = {
    'versionDescriptor.version': main.objectId,
    'versionDescriptor.versionType': 'commit',
  };
  const read = async (path: string): Promise<unknown> =>
    JSON.parse(
      (await call(content, '/items', { path, includeContent: 'true', $format: 'json', ...at }))
        .content,
    );

  const config = governanceConfigSchema.safeParse(await read(CONFIG_FILE));
  if (!config.success) {
    const issue = config.error.issues[0];
    throw new Error(`${CONFIG_FILE}: ${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`);
  }

  /** What proves one file, or why it proves nothing. */
  const open = async (path: string, name: RequestPath) => {
    const file = requestFileSchema.safeParse(await read(path));
    if (!file.success) throw new Error('its content is not valid');
    if (!isNamedAs(file.data, name)) {
      throw new Error('its name does not match its content');
    }
    const history = await call(commits, '/commits', {
      'searchCriteria.itemPath': path,
      'searchCriteria.itemVersion.version': main.objectId,
      'searchCriteria.itemVersion.versionType': 'commit',
      'searchCriteria.$top': '2',
    });
    const [commit, older] = history.value;
    if (commit === undefined || older !== undefined) {
      throw new Error('it was changed after being approved');
    }
    const found = await call(
      byCommit,
      '/pullrequestquery',
      {},
      {
        queries: [{ type: 'lastMergeCommit', items: [commit.commitId] }],
      },
    );
    const id = found.results.flatMap((r) => r[commit.commitId] ?? [])[0]?.pullRequestId;
    if (id === undefined) throw new Error(NOT_A_SQUASH);
    const facts = await call(pull, `/pullRequests/${String(id)}`, {});
    if (
      facts.status !== 'completed' ||
      facts.targetRefName !== CONFIG_BRANCH ||
      facts.lastMergeCommit?.commitId !== commit.commitId
    ) {
      throw new Error(NOT_A_SQUASH);
    }
    // What was approved is one file: anything else in the pull request may not have been seen.
    if (facts.sourceRefName !== `${REQUEST_BRANCHES}${name.id}`) {
      throw new Error('it arrived in the pull request of something else');
    }
    const brought = await call(changes, `/commits/${commit.commitId}/changes`, { top: '100' });
    const files = brought.changes.filter(
      ({ item }) => item.isFolder !== true && item.gitObjectType !== 'tree',
    );
    if (files.length !== 1 || files[0]?.item.path !== path) {
      throw new Error('its pull request changed other files too');
    }
    if (facts.completionOptions?.bypassPolicy === true) {
      throw new Error('its pull request was completed without meeting the branch policies');
    }
    return { file: file.data, at: commit.committer.date, pull: toFacts(facts) };
  };

  return {
    config: config.data,
    exceptionsFor: async (fingerprints, repository) => {
      const tree = await call(items, '/items', { scopePath: '/', recursionLevel: 'full', ...at });
      const paths = tree.value.filter((i) => i.isFolder !== true).map((i) => i.path);
      const revoked = new Set(paths.map(parseRevocationPath));
      const here = repositoryHash(repository);
      const wanted = paths
        .flatMap((path) => {
          const name = parseRequestPath(path);
          return name?.repository === here && fingerprints.has(name.fingerprint)
            ? [{ path, name }]
            : [];
        })
        // The newest first: they are the ones that may be in force.
        .sort((a, b) => b.name.id.localeCompare(a.name.id));
      // Findings with a request that could not be read: their renewals cannot be counted.
      const uncertain = new Set(wanted.slice(MAX_FILES).map(({ name }) => name.fingerprint));
      const problems: string[] = [];
      if (wanted.length > MAX_FILES) {
        problems.push(
          `${CONFIG_REPOSITORY}: more than ${String(MAX_FILES)} requests over these findings; the rest are not applied`,
        );
      }
      const opened = await inParallel(wanted.slice(0, MAX_FILES), async ({ path, name }) => {
        try {
          return await open(path, name);
        } catch (error) {
          uncertain.add(name.fingerprint);
          if (!revoked.has(name.id)) {
            problems.push(`${name.id} is not applied: ${messageOf(error)}`);
          }
          return undefined;
        }
      });
      const known = opened.filter((o) => o !== undefined);
      const over = ({ file }: (typeof known)[number]) =>
        `${file.target.repository.toLowerCase()} ${file.target.fingerprint}`;
      const earlier = (one: (typeof known)[number]) =>
        uncertain.has(one.file.target.fingerprint)
          ? undefined
          : known.filter((o) => over(o) === over(one) && o.at < one.at).length;
      const registered = known
        .filter(({ file }) => !revoked.has(file.id))
        .map((one): RegisteredException => ({
          file: one.file,
          requester: one.pull.createdBy,
          approvers: approversOf(one.pull, config.data),
          // By the date of the server: the one in the file is written by who asks.
          renewals: earlier(one),
          approvedAt: one.at,
        }));
      return { registered, problems };
    },
  };
}

const toFacts = (p: z.infer<typeof pull>): PullFacts => ({
  status: 'completed',
  createdBy: p.createdBy.id,
  bypassed: p.completionOptions?.bypassPolicy === true,
  votes: p.reviewers
    // The entry of the team itself repeats the vote of one of its members.
    .filter((r) => r.isContainer !== true)
    .map((r) => ({
      id: r.id,
      name: r.displayName ?? '',
      vote: r.vote,
      votedFor: (r.votedFor ?? []).map((v) => v.id),
    })),
});

function hint(status: number): string {
  if (status === 401 || status === 403 || status === 404) {
    return ` (does ${CONFIG_REPOSITORY} exist, is it declared under "uses" in the job, and can the build service read it?)`;
  }
  return '';
}

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

async function inParallel<T, R>(all: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < all.length; i += PARALLEL) {
    results.push(...(await Promise.all(all.slice(i, i + PARALLEL).map(run))));
  }
  return results;
}
