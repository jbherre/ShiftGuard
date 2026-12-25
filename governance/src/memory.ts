/* eslint-disable @typescript-eslint/require-await -- the real one is async, and a throw here must reject */
// Azure DevOps in memory: the tests and the local page. It applies the same branch policies the
// wizard creates, so a request is completed only with the approvals they ask for.
import { CONFIG_BRANCH, CONFIG_FILE, governanceConfigSchema } from '@shiftguard/core/governance';
import {
  AdoError,
  BranchMoved,
  sameId,
  type Backend,
  type FileChange,
  type Person,
  type Policy,
  type Pull,
  type PullNote,
  type Runs,
  type Team,
} from './ports.js';

export interface MemoryOptions {
  me: Person;
  repository?: boolean;
  teams: (Team & { members: Person[] })[];
  runs?: Runs;
  now?: () => Date;
}

export interface Memory extends Backend {
  /** From now on, as another person. */
  become: (person: Person) => void;
  /** Without policies, as an administrator could do. */
  bypass: (id: number) => void;
  policiesNow: Policy[];
}

type Tree = ReadonlyMap<string, string>;

export function memoryBackend(options: MemoryOptions): Memory {
  const { teams, now = () => new Date(), runs = { runs: [], errors: [] } } = options;
  let me = options.me;
  const commits = new Map<string, Tree>();
  const branches = new Map<string, string>();
  /** The commit of the main branch from which each commit of another one comes. */
  const origins = new Map<string, string>();
  const pulls: Pull[] = [];
  const notes = new Map<number, PullNote[]>();
  const policiesNow: Policy[] = [];
  const at = () => now().toISOString();

  const tree = (commit: string): Tree => {
    const found = commits.get(commit);
    if (found === undefined) throw new AdoError(404, 'Reading the commit');
    return found;
  };
  const save = (files: Tree) => {
    const commit = (commits.size + 1).toString(16).padStart(40, '0');
    commits.set(commit, files);
    return commit;
  };
  const find = (id: number): Pull => {
    const pull = pulls.find((p) => p.id === id);
    if (pull === undefined) throw new AdoError(404, 'Reading the pull request');
    return pull;
  };
  const change = (id: number, patch: Partial<Pull>) => {
    const i = pulls.findIndex((p) => p.id === id);
    pulls[i] = { ...find(id), ...patch };
  };
  const note = (id: number, n: PullNote) => {
    notes.set(id, [...(notes.get(id) ?? []), n]);
  };
  const main = (): Tree => {
    const head = branches.get(CONFIG_BRANCH);
    return head === undefined ? new Map() : tree(head);
  };
  const changed = (pull: Pull) => {
    return diff(pull.commit);
  };
  const diff = (commit: string) => {
    const before = tree(origins.get(commit) ?? commit);
    const after = tree(commit);
    return [
      ...[...after].filter(([p, text]) => before.get(p) !== text),
      ...[...before].filter(([p]) => !after.has(p)).map(([p]) => [p, undefined] as const),
    ];
  };
  const merge = (id: number, bypassed: boolean) => {
    const pull = find(id);
    const files = new Map(main());
    for (const [path, text] of changed(pull)) {
      if (text === undefined) files.delete(path);
      else files.set(path, text);
    }
    branches.set(CONFIG_BRANCH, save(files));
    branches.delete(pull.branch);
    change(id, { status: 'completed', closedAt: at(), bypassed });
  };
  const complete = (id: number) => {
    const pull = find(id);
    const config = governanceConfigSchema.safeParse(JSON.parse(main().get(CONFIG_FILE) ?? '{}'));
    if (!config.success || policiesNow.length === 0) return;
    const { security, risk } = config.data.approvers;
    const needs = [security.id];
    if (changed(pull).some(([p]) => p.startsWith('/requests/two-approvals/'))) needs.push(risk.id);
    const votes = pull.votes.filter((v) => v.vote >= 5 && !sameId(v.id, pull.createdBy.id));
    const blocked = pull.votes.some((v) => v.vote < 0);
    if (!blocked && needs.every((t) => votes.some((v) => v.votedFor.includes(t)))) merge(id, false);
  };

  return {
    organization: 'contoso',
    project: 'Store',
    reposUrl: 'https://dev.azure.com/contoso/Store/_git',
    pullUrl: (id) =>
      `https://dev.azure.com/contoso/Store/_git/shiftguard-config/pullrequest/${String(id)}`,
    policiesNow,
    become: (person) => {
      me = person;
    },
    bypass: (id) => {
      merge(id, true);
    },
    me: () => Promise.resolve(me),
    repository: () => Promise.resolve(options.repository === false ? undefined : 'repo-1'),
    branches: () => Promise.resolve(new Map(branches)),
    files: async (commit) =>
      [...tree(commit)].map(([path, text]) => ({ path, objectId: `${path} ${text}` })),
    read: async (path, commit) => {
      const text = tree(commit).get(path);
      if (text === undefined) throw new AdoError(404, 'Reading a file');
      return text;
    },
    changes: async (commit) => {
      const before = tree(origins.get(commit) ?? commit);
      return diff(commit).map(([path, text]) => ({
        path,
        type: text === undefined ? 'delete' : before.has(path) ? 'edit' : 'add',
      }));
    },
    pulls: () => Promise.resolve([...pulls].reverse()),
    pull: async (id) => find(id),
    notes: (id) => Promise.resolve(notes.get(id) ?? []),
    push: async ({ branch, base, changes }) => {
      const tip = branches.get(branch);
      if (tip !== undefined && tip !== base) throw new BranchMoved(branch);
      const files = new Map(base === undefined ? [] : tree(base));
      changes.forEach((c: FileChange) => {
        if (c.type === 'delete') files.delete(c.path);
        else files.set(c.path, c.content ?? '');
      });
      const commit = save(files);
      if (branch !== CONFIG_BRANCH && base !== undefined) {
        origins.set(commit, origins.get(base) ?? base);
      }
      branches.set(branch, commit);
      const open = pulls.find((p) => p.branch === branch && p.status === 'active');
      if (open === undefined) return;
      change(open.id, { commit, votes: open.votes.map((v) => ({ ...v, vote: 0 })) });
      note(open.id, { kind: 'push', at: at(), by: me });
    },
    openPull: async ({ branch, title }) => {
      const id = pulls.length + 1;
      pulls.push({
        ...{ id, title, status: 'active', createdBy: me, createdAt: at(), branch },
        ...{ commit: branches.get(branch) ?? '', votes: [], bypassed: false },
      });
      return id;
    },
    vote: async (id, vote) => {
      const others = find(id).votes.filter((v) => v.id !== me.id);
      const votedFor = teams.filter((t) => t.members.some((m) => m.id === me.id)).map((t) => t.id);
      change(id, { votes: [...others, { ...me, vote, votedFor }] });
      note(id, { kind: 'vote', at: at(), by: me, vote });
      complete(id);
    },
    comment: async (id, text) => {
      note(id, { kind: 'comment', at: at(), by: me, text });
    },
    abandon: async (id) => {
      change(id, { status: 'abandoned', closedAt: at() });
    },
    teams: () => Promise.resolve(teams.map(({ id, name }) => ({ id, name }))),
    members: (team) => Promise.resolve(teams.find((t) => sameId(t.id, team))?.members ?? []),
    myTeams: () =>
      Promise.resolve(teams.filter((t) => t.members.some((m) => m.id === me.id)).map((t) => t.id)),
    policies: () => Promise.resolve(policiesNow),
    createPolicy: async (policy) => {
      policiesNow.push(policy);
    },
    runs: () => Promise.resolve(runs),
  };
}
