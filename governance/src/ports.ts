// What the governance hub needs from Azure DevOps. Everything runs as the signed-in person: who may
// do what is decided there, by permissions and branch policies, never by this page.
import type { PullFacts } from '@shiftguard/core/governance';
import type { PipelineRun } from '../../ui/src/shared/hub.js';

export interface Person {
  id: string;
  name: string;
}
export type Team = Person;

export interface Pull extends Omit<PullFacts, 'createdBy'> {
  id: number;
  title: string;
  createdBy: Person;
  createdAt: string;
  closedAt?: string;
  /** refs/heads/… */
  branch: string;
  /** Last commit of the source branch that Azure DevOps compared. */
  commit: string;
}

export interface FileEntry {
  path: string;
  /** Hash of the content: the same one is never read twice. */
  objectId: string;
}

export interface FileChange {
  type: 'add' | 'edit' | 'delete';
  path: string;
  content?: string;
}

/** Something said or done in a pull request, oldest first. */
export type PullNote =
  | { kind: 'comment'; at: string; by: Person; text: string }
  | { kind: 'vote'; at: string; by: Person; vote: number }
  | { kind: 'push'; at: string; by: Person };

export interface PolicyScope {
  repositoryId?: string | null | undefined;
  refName?: string | null | undefined;
  matchKind?: string | undefined;
}
export interface Policy {
  type: string;
  isEnabled: boolean;
  isBlocking: boolean;
  settings: Record<string, unknown> & { scope: PolicyScope[] };
}

export interface Runs {
  runs: PipelineRun[];
  errors: string[];
}

export interface Backend {
  organization: string;
  project: string;
  /** Link to Repos of the project, and to a pull request. */
  reposUrl: string;
  pullUrl: (id: number) => string;
  me: () => Promise<Person>;
  /** The id of the configuration repository, or undefined when nobody created it. */
  repository: () => Promise<string | undefined>;
  /** Branches by full name with their last commit. */
  branches: () => Promise<Map<string, string>>;
  files: (commit: string) => Promise<FileEntry[]>;
  read: (path: string, commit: string) => Promise<string>;
  /** The files that a commit changes since it left the main branch: what a pull request brings. */
  changes: (commit: string, main: string) => Promise<{ path: string; type: string }[]>;
  /** Every pull request into main, newest first. */
  pulls: () => Promise<Pull[]>;
  pull: (id: number) => Promise<Pull>;
  notes: (id: number) => Promise<PullNote[]>;
  /**
   * One commit. `base` is the last commit of the branch or, for a new branch, the one it starts
   * from; undefined in an empty repository. Rejects with BranchMoved when someone was faster.
   */
  push: (change: {
    branch: string;
    base: string | undefined;
    message: string;
    changes: FileChange[];
  }) => Promise<void>;
  /** Into main, completing itself with one commit when the policies are met. */
  openPull: (pull: { branch: string; title: string; description: string }) => Promise<number>;
  vote: (id: number, vote: number) => Promise<void>;
  comment: (id: number, text: string) => Promise<void>;
  abandon: (id: number) => Promise<void>;
  teams: () => Promise<Team[]>;
  members: (team: string) => Promise<Person[]>;
  /** Teams this person is in, also through another group. */
  myTeams: () => Promise<string[]>;
  policies: () => Promise<Policy[]>;
  createPolicy: (policy: Policy) => Promise<void>;
  runs: () => Promise<Runs>;
}

/** Beyond this the hub says that it does not show everything. */
export const MAX_PULLS = 1000;

export class BranchMoved extends Error {}

/** An answer of Azure DevOps that is not a success. Never carries the body: it may have data. */
export class AdoError extends Error {
  constructor(
    readonly status: number,
    action: string,
  ) {
    super(`${action}: HTTP ${String(status)}`);
  }
}

export const sameId = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** At most six requests in flight, in order. */
export async function pool<T, R>(
  items: readonly T[],
  run: (item: T) => Promise<R>,
  size = 6,
): Promise<R[]> {
  const out: R[] = [];
  const queue = items.entries();
  const worker = async () => {
    for (const [i, item] of queue) out[i] = await run(item);
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}
