// The requests of the project, read from the configuration repository and its pull requests.
import {
  CONFIG_BRANCH,
  CONFIG_FILE,
  REQUEST_BRANCHES,
  approversOf,
  assign,
  describes,
  fileTarget,
  governanceConfigSchema,
  isNamedAs,
  parseRequestPath,
  parseRevocationPath,
  repositoryHash,
  requestFileSchema,
  revocationPath,
  revocationSchema,
  stateOf,
  type GovernanceConfig,
  type RequestFile,
  type Stage,
} from '@shiftguard/core/governance';
import {
  MAX_RENEWALS,
  daysUntil,
  phaseOf,
  refusal,
  stagesFor,
  type Approval,
  type Decision,
  type ExceptionRequest,
  type RequestPhase,
  type RequestTarget,
} from '@shiftguard/core/requests';
import type { Role } from '@shiftguard/core/roles';
import {
  findingKey,
  findingOf,
  readRuns,
  type FoundFinding,
  type PipelineMode,
} from './findings.js';
import {
  MAX_PULLS,
  pool,
  sameId,
  type Backend,
  type FileEntry,
  type Person,
  type Pull,
} from './ports.js';

export const MAX_FILES = 500;
const MAX_CLOSED = 200;
const REVOKE = `${REQUEST_BRANCHES}revoke-`;
const ID = /^EXC-\d{4}-\d{4,6}$/;

export const branchOf = (id: string): string => `${REQUEST_BRANCHES}${id}`;
/** Always a new one: whoever prepared a branch with that name could have left more things in it. */
export const revocationBranch = (id: string, attempt = 1): string =>
  `${REVOKE}${id}${attempt > 1 ? `.${String(attempt)}` : ''}`;

/** Which request a branch is about, and whether it is to revoke it. */
export function parseBranch(branch: string): { id: string; revokes: boolean } | undefined {
  const revokes = branch.startsWith(REVOKE);
  if (!revokes && !branch.startsWith(REQUEST_BRANCHES)) return undefined;
  const name = branch.slice(revokes ? REVOKE.length : REQUEST_BRANCHES.length);
  const id = revokes ? name.replace(/\.\d{1,3}$/, '') : name;
  return ID.test(id) ? { id, revokes } : undefined;
}

export interface Revocation {
  pull: Pull;
  /** The commit this person reads. */
  commit: string;
  reason: string;
  /** Its pull request does something else than revoking this one. */
  extra: boolean;
}

export interface RequestRecord {
  file: RequestFile;
  path: string;
  pull: Pull;
  /** The commit this person reads: a decision is about this one. */
  commit: string;
  finding: FoundFinding | undefined;
  stages: readonly Stage[];
  renewals: number;
  /** In the shape core reasons about, so its rules are the same ones as in the portal. */
  request: ExceptionRequest;
  phase: RequestPhase;
  approvals: ReadonlyMap<Stage, string>;
  /** Every approval is there and Azure DevOps has not completed the pull request yet. */
  completing: boolean;
  /** It is in main without what the task demands, so the scan ignores it. */
  untrusted: boolean;
  /** Its pull request changes something else: approving it would approve that too. */
  extra: boolean;
  /** It says that it is about another rule or file than the finding it would cover. */
  misleading: boolean;
  /** An earlier one over the same finding cannot be trusted, so the renewals are unknown. */
  doubtful: boolean;
  /** The pull request that asks to revoke it, still open. */
  revocation: Revocation | undefined;
  /** Who asked for the revocation that is in main, and why. */
  revoked: { by: Person; at: string; comment: string } | undefined;
}

export type SetupState = 'no-repository' | 'not-configured' | 'bad-config' | 'ready';

export interface Snapshot {
  setup: SetupState;
  me: Person;
  roles: Role[];
  config: GovernanceConfig | undefined;
  records: RequestRecord[];
  /** Files in main that nobody approved in a pull request, or that cannot be read. */
  ignored: string[];
  /** Findings (doubtKey) with a file in main that cannot be trusted. */
  doubts: ReadonlySet<string>;
  truncated: boolean;
  findings: FoundFinding[];
  pipelines: PipelineMode[];
  errors: string[];
}

/** Contents never change under the same hash, so each file is read once per visit. */
export type Cache = Map<string, string>;

function parseFile(text: string, path: string): RequestFile | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  const file = requestFileSchema.safeParse(data);
  const at = parseRequestPath(path);
  if (!file.success || at === undefined) return undefined;
  // The task looks for files by their name: one that says something else is not trusted.
  return isNamedAs(file.data, at) ? file.data : undefined;
}

export function rolesOf(config: GovernanceConfig | undefined, teams: readonly string[]): Role[] {
  const roles: Role[] = ['Developer'];
  if (config === undefined) return roles;
  const inTeam = (id: string) => teams.some((t) => sameId(t, id));
  if (inTeam(config.approvers.security.id)) roles.push('SecurityApprover');
  if (inTeam(config.approvers.risk.id)) roles.push('RiskOwner');
  return roles;
}

export async function readConfig(
  backend: Backend,
): Promise<{ setup: SetupState; config?: GovernanceConfig; head?: string; files: FileEntry[] }> {
  if ((await backend.repository()) === undefined) return { setup: 'no-repository', files: [] };
  const head = (await backend.branches()).get(CONFIG_BRANCH);
  if (head === undefined) return { setup: 'not-configured', files: [] };
  const files = await backend.files(head);
  if (!files.some((f) => f.path === CONFIG_FILE)) return { setup: 'not-configured', head, files };
  let data: unknown;
  try {
    data = JSON.parse(await backend.read(CONFIG_FILE, head));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const config = governanceConfigSchema.safeParse(data);
  return config.success
    ? { setup: 'ready', config: config.data, head, files }
    : { setup: 'bad-config', head, files };
}

async function memberships(
  backend: Backend,
  me: Person,
  config: GovernanceConfig,
): Promise<string[]> {
  const mine = await backend.myTeams();
  // The list of my teams may leave out one I am in directly.
  const { security, risk } = config.approvers;
  const direct = await pool([security.id, risk.id], async (id) =>
    (await backend.members(id).catch(() => [])).some((p) => sameId(p.id, me.id)) ? [id] : [],
  );
  return [...mine, ...direct.flat()];
}

export async function load(backend: Backend, cache: Cache, now: Date): Promise<Snapshot> {
  const [me, { setup, config, head, files }, { runs, errors }] = await Promise.all([
    backend.me(),
    readConfig(backend),
    backend.runs(),
  ]);
  const { pipelines, findings } = readRuns(runs, backend);
  const base = { setup, me, config, findings, pipelines, errors };
  if (config === undefined || head === undefined) {
    return {
      ...base,
      roles: rolesOf(undefined, []),
      records: [],
      ignored: [],
      doubts: new Set(),
      truncated: false,
    };
  }
  const [pulls, branches, teams] = await Promise.all([
    backend.pulls(),
    backend.branches(),
    memberships(backend, me, config),
  ]);
  const roles = rolesOf(config, teams);

  const byBranch = new Map<string, Pull>();
  // Newest first: the last pull request of a branch is the one that counts.
  for (const p of pulls) if (!byBranch.has(p.branch)) byBranch.set(p.branch, p);
  const revoked = new Map<string, string>();
  for (const f of files) {
    const id = parseRevocationPath(f.path);
    if (id !== undefined) revoked.set(id, f.path);
  }
  const reasons = new Map<string, string>();
  const ignored: string[] = [];
  const drafts: {
    file: RequestFile;
    path: string;
    pull: Pull;
    commit: string;
    extra: boolean;
  }[] = [];

  const inMain = files
    .filter((f) => parseRequestPath(f.path) !== undefined)
    .sort((a, b) => idOf(b.path).localeCompare(idOf(a.path)));
  const read = async (path: string, commit: string, key: string): Promise<string> => {
    const saved = cache.get(key);
    if (saved !== undefined) return saved;
    const text = await backend.read(path, commit);
    cache.set(key, text);
    return text;
  };
  const doubts = new Set<string>();
  const doubt = (path: string) => {
    const at = parseRequestPath(path);
    if (at !== undefined) doubts.add(`${at.repository} ${at.fingerprint}`);
  };
  await pool(inMain.slice(0, MAX_FILES), async (f) => {
    // One that cannot be read must not leave everyone without the page.
    const text = await read(f.path, head, f.objectId).catch(() => '');
    const file = parseFile(text, f.path);
    const pull = byBranch.get(branchOf(idOf(f.path)));
    if (pull?.bypassed === true) doubt(f.path);
    if (file === undefined || pull?.status !== 'completed') {
      doubt(f.path);
      ignored.push(f.path);
    } else drafts.push({ file, path: f.path, pull, commit: head, extra: false });
  });
  for (const f of inMain.slice(MAX_FILES)) doubt(f.path);

  await pool([...revoked], async ([id, path]) => {
    const entry = files.find((f) => f.path === path);
    const text = await read(path, head, entry?.objectId ?? path).catch(() => '');
    reasons.set(id, reasonOf(text));
  });

  const others = [...byBranch.values()].filter((p) => {
    const about = parseBranch(p.branch);
    return about?.revokes === false && p.status !== 'completed';
  });
  const open = others.filter((p) => p.status === 'active');
  const closed = others.filter((p) => p.status === 'abandoned');
  await pool([...open, ...closed.slice(0, MAX_CLOSED)], async (pull) => {
    const id = parseBranch(pull.branch)?.id ?? '';
    // The tip of the branch: the commit of the pull request takes a moment to follow a push.
    const commit =
      (pull.status === 'active' ? branches.get(pull.branch) : undefined) ?? pull.commit;
    try {
      const entry = (await backend.files(commit)).find((f) => parseRequestPath(f.path)?.id === id);
      if (entry === undefined) throw new Error('No file');
      const file = parseFile(await read(entry.path, commit, entry.objectId), entry.path);
      if (file === undefined) throw new Error('Not a request');
      const extra =
        pull.status === 'active' && !(await onlyAdds(backend, commit, head, entry.path));
      drafts.push({ file, path: entry.path, pull, commit, extra });
    } catch {
      // A branch with that name can have anything, and an old commit may be gone.
      if (pull.status === 'active') ignored.push(pull.branch);
    }
  });

  // Newest first, as they come.
  const revocations = pulls.flatMap((pull) => {
    const about = parseBranch(pull.branch);
    return about?.revokes === true ? [{ id: about.id, pull }] : [];
  });
  const asked = new Map<string, Revocation>();
  await pool(
    revocations.filter(({ pull }) => pull.status === 'active'),
    async ({ id, pull }) => {
      const commit = branches.get(pull.branch) ?? pull.commit;
      const path = revocationPath(id);
      const [reason, clean] = await Promise.all([
        backend.read(path, commit).then(reasonOf, () => ''),
        onlyAdds(backend, commit, head, path).catch(() => false),
      ]);
      if (!asked.has(id)) asked.set(id, { pull, commit, reason, extra: !clean });
    },
  );

  const records = drafts.map((d): RequestRecord => {
    const { id } = d.file;
    const renewals = drafts.filter(
      (o) =>
        o.pull.status === 'completed' &&
        findingKey(o.file.target) === findingKey(d.file.target) &&
        o.file.id !== id &&
        // By the date it entered, as the task counts them.
        (d.pull.status !== 'completed' || (o.pull.closedAt ?? '') < (d.pull.closedAt ?? '')),
    ).length;
    const accepted = revocations.find((o) => o.id === id && o.pull.status === 'completed')?.pull;
    const at = accepted?.closedAt ?? d.pull.closedAt ?? d.pull.createdAt;
    return toRecord(
      {
        ...d,
        ...{ renewals, finding: findingOf(findings, d.file) },
        doubtful: doubts.has(doubtKey(d.file.target)),
        revocation: asked.get(id),
        revoked: revoked.has(id)
          ? {
              ...{ at, comment: reasons.get(id) ?? '' },
              by: accepted?.createdBy ?? { id: '', name: '-' },
            }
          : undefined,
      },
      config,
      now,
    );
  });
  records.sort(
    (a, b) =>
      b.request.updatedAt.localeCompare(a.request.updatedAt) || b.file.id.localeCompare(a.file.id),
  );
  return {
    ...base,
    roles,
    records,
    ignored,
    doubts,
    truncated: inMain.length > MAX_FILES || closed.length > MAX_CLOSED || pulls.length >= MAX_PULLS,
  };
}

/** The finding of a request, as the names of the files say it. */
export const doubtKey = (target: Pick<RequestTarget, 'repository' | 'fingerprint'>): string =>
  `${repositoryHash(target.repository)} ${target.fingerprint}`;

/** Whether that is all that a pull request brings. */
async function onlyAdds(backend: Backend, commit: string, main: string, path: string) {
  const changes = await backend.changes(commit, main);
  return changes.length === 1 && changes[0]?.path === path && changes[0].type === 'add';
}

/** What decides the approvals. When the earlier ones cannot be counted, the task asks for both. */
export const countedRenewals = (renewals: number, doubtful: boolean): number =>
  doubtful ? Math.max(renewals, MAX_RENEWALS + 1) : renewals;

const idOf = (path: string) => parseRequestPath(path)?.id ?? '';

/** Only the file being there counts; what it says is just shown. */
function reasonOf(text: string): string {
  try {
    const file = revocationSchema.safeParse(JSON.parse(text));
    return file.success ? file.data.reason : '';
  } catch {
    return '';
  }
}

type Known = Pick<
  RequestRecord,
  | 'file'
  | 'path'
  | 'pull'
  | 'commit'
  | 'renewals'
  | 'finding'
  | 'revocation'
  | 'revoked'
  | 'extra'
  | 'doubtful'
>;
function toRecord(d: Known, config: GovernanceConfig, now: Date): RequestRecord {
  const { file, pull, renewals, finding } = d;
  const target = fileTarget(file);
  // As the task does it: the severity of the scan, not the one that the file says.
  const { severity } = finding?.target ?? target;
  const overridden = target.severityOverridden ?? finding?.target.severityOverridden ?? false;
  const counting = countedRenewals(renewals, d.doubtful);
  const stages = stagesFor(file.draft.type, severity, counting, overridden);
  const facts = { ...pull, createdBy: pull.createdBy.id };
  const people = approversOf(facts, config);
  const complete = assign(people, stages);
  const state = stateOf(facts, config, stages, d.revoked !== undefined);

  const approvals = new Map<Stage, string>();
  const counted: Approval[] = [];
  for (const stage of stages) {
    const by =
      complete?.get(stage) ??
      people.find((a) => a.stages.includes(stage) && ![...counted].some((c) => c.subject === a.by));
    if (by === undefined) continue;
    approvals.set(stage, by.name);
    counted.push({ stage, subject: by.by, email: by.name, at: pull.closedAt ?? pull.createdAt });
  }
  const request: ExceptionRequest = {
    ...{ id: file.id, kind: 'exception', version: 1, state },
    requester: { subject: pull.createdBy.id.toLowerCase(), email: pull.createdBy.name },
    target,
    draft: file.draft,
    approvals: counted,
    renewals: counting,
    createdAt: pull.createdAt,
    updatedAt: pull.closedAt ?? pull.createdAt,
  };
  return {
    ...d,
    stages,
    request,
    phase: phaseOf(request, now),
    approvals,
    misleading: finding !== undefined && !describes(target, finding.target),
    completing: pull.status === 'active' && complete !== undefined,
    untrusted:
      pull.status === 'completed' &&
      (pull.bypassed ||
        complete === undefined ||
        (finding !== undefined && !describes(target, finding.target))),
  };
}

const DECISIONS = ['approve', 'request-changes', 'reject', 'withdraw'] as const;

export const actorOf = ({ me, roles }: Pick<Snapshot, 'me' | 'roles'>) => ({
  subject: me.id.toLowerCase(),
  email: me.name,
  roles,
});

/** What this person can do now. Azure DevOps asks the same again with its own rules. */
export function actionsOf(record: RequestRecord, snapshot: Snapshot, now: Date): Decision[] {
  const actor = actorOf(snapshot);
  return DECISIONS.filter(
    (a) =>
      !(a === 'approve' && (record.completing || record.extra || record.misleading)) &&
      refusal(record.request, a, actor, now) === undefined,
  );
}

const inForce = (phase: RequestPhase) => phase === 'approved' || phase === 'expiring-soon';

/** Revoking only lowers the risk: who approves may ask for it, and so may who requested it. */
export const canRevoke = (record: RequestRecord, { me, roles }: Snapshot): boolean =>
  inForce(record.phase) &&
  record.revocation === undefined &&
  (roles.length > 1 || sameId(record.pull.createdBy.id, me.id));

export const canDecideRevocation = (record: RequestRecord, { me, roles }: Snapshot): boolean =>
  record.revocation !== undefined &&
  roles.includes('SecurityApprover') &&
  !sameId(record.revocation.pull.createdBy.id, me.id);

/** The last request over a finding. */
export const lastOver = (
  records: readonly RequestRecord[],
  finding: FoundFinding,
): RequestRecord | undefined =>
  records
    .filter((r) => findingKey(r.file.target) === findingKey(finding.target))
    .sort((a, b) => b.pull.createdAt.localeCompare(a.pull.createdAt))[0];

export const renewalsOver = (records: readonly RequestRecord[], finding: FoundFinding): number =>
  records.filter(
    (r) =>
      r.pull.status === 'completed' && findingKey(r.file.target) === findingKey(finding.target),
  ).length;

export function rowOf(record: RequestRecord, snapshot: Snapshot, now: Date) {
  const { file, phase, pull } = record;
  return {
    ...{ id: file.id, phase, type: file.draft.type, expires: file.draft.expires },
    daysLeft: daysUntil(file.draft.expires, now),
    target: {
      ...record.request.target,
      severity: record.finding?.target.severity ?? file.target.severity,
    },
    requester: pull.createdBy.name,
    mine: sameId(pull.createdBy.id, snapshot.me.id),
    waitsForMe:
      actionsOf(record, snapshot, now).includes('approve') || canDecideRevocation(record, snapshot),
  };
}
