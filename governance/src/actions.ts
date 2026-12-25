// What a person does with a request. Each action checks the rules first to explain a refusal, but
// what enforces them is Azure DevOps (branch policies) and the task (it reads the votes again).
import {
  CONFIG_BRANCH,
  folderFor,
  parseRequestPath,
  repositoryHash,
  requestPath,
  revocationPath,
  toRequestFile,
} from '@shiftguard/core/governance';
import {
  RequestError,
  decide as checkDecision,
  resubmit as checkResubmit,
  stagesFor,
  submit as checkSubmit,
  type Decision,
  type RequestDraft,
  type RequestErrorCode,
  type RequestTarget,
} from '@shiftguard/core/requests';
import { shortTitle } from '@shiftguard/design';
import type { FoundFinding } from './findings.js';
import { AdoError, BranchMoved, type Backend } from './ports.js';
import {
  actorOf,
  branchOf,
  canDecideRevocation,
  canRevoke,
  countedRenewals,
  doubtKey,
  lastOver,
  parseBranch,
  renewalsOver,
  revocationBranch,
  type RequestRecord,
  type Snapshot,
} from './registry.js';

/** Something the person has to know, with the text that explains it (req.error.*). */
export class Refused extends Error {
  constructor(readonly code: RequestErrorCode | 'changed-meanwhile' | 'not-found') {
    super(code);
  }
}

function rules(check: () => unknown): void {
  try {
    check();
  } catch (error) {
    throw error instanceof RequestError ? new Refused(error.code) : error;
  }
}

export const codeOf = (error: unknown): string | undefined => {
  if (error instanceof Refused) return error.code;
  if (error instanceof BranchMoved) return 'changed-meanwhile';
  return undefined;
};

/* Text for the pull request */

/** What people and scanners write is shown as text: no links, mentions or images. */
export const escapeMarkdown = (text: string): string =>
  text
    .replace(/\p{C}/gu, (c) => (c === '\n' ? c : ' '))
    .replace(/[\\`*_{}[\]()#+\-.!|<>~@:&]/g, '\\$&');
/** The same text back, to show it here. */
export const unescapeMarkdown = (text: string): string =>
  text.replace(/\\([\\`*_{}[\]()#+\-.!|<>~@:&])/g, '$1');

const LABELS = {
  reason: 'Reason',
  evidence: 'Evidence',
  impact: 'Impact',
  controls: 'Protection meanwhile',
  owner: 'Owner',
  ticket: 'Ticket',
  expires: 'Expires',
} as const;

export function describePull(target: RequestTarget, draft: RequestDraft): string {
  const said = new Map<string, string>(Object.entries(draft));
  const line = (label: string, value: string | undefined) =>
    value === undefined || value === ''
      ? []
      : [`- **${label}:** ${escapeMarkdown(value).replace(/\s*\n\s*/g, ' ')}`];
  const text = [
    ...line('Finding', target.title),
    ...line('Severity', target.severity),
    ...line('Rule', `${target.tool} ${target.ruleId}`),
    ...line('Repository', target.repository),
    ...line('File', target.file),
    ...line('Type', draft.type),
    ...Object.entries(LABELS).flatMap(([key, label]) => line(label, said.get(key))),
    '',
    'Created with ShiftGuard Governance. Approving this pull request approves the exception.',
  ].join('\n');
  // The limit of Azure DevOps is 4000: the file always has all of it.
  return text.length <= 4000 ? text : `${text.slice(0, 3950)}\n\n(continues in the file)`;
}

const titleOf = (id: string, target: RequestTarget) =>
  `${id}: ${shortTitle(target.title)}`.replace(/\p{C}/gu, ' ').slice(0, 200);

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/* Requesting */

const TRIES = 5;

async function nextNumber(backend: Backend, head: string, year: number): Promise<number> {
  const [files, pulls, branches] = await Promise.all([
    backend.files(head),
    backend.pulls(),
    backend.branches(),
  ]);
  const ids = [
    ...files.flatMap((f) => parseRequestPath(f.path)?.id ?? []),
    ...[...pulls.map((p) => p.branch), ...branches.keys()].flatMap((b) => parseBranch(b)?.id ?? []),
  ];
  const prefix = `EXC-${String(year)}-`;
  return (
    Math.max(
      0,
      ...ids.filter((id) => id.startsWith(prefix)).map((id) => Number(id.slice(prefix.length))),
    ) + 1
  );
}

const idFor = (at: Date, number: number) =>
  `EXC-${String(at.getUTCFullYear())}-${String(number).padStart(4, '0')}`;

export async function createRequest(
  backend: Backend,
  snapshot: Snapshot,
  finding: FoundFinding,
  draft: RequestDraft,
  now: Date,
): Promise<string> {
  const { target } = finding;
  const previous = lastOver(snapshot.records, finding)?.request;
  rules(() =>
    checkSubmit(
      { id: 'EXC-0000-0000', draft, target, ...(previous === undefined ? {} : { previous }) },
      actorOf(snapshot),
      now,
    ),
  );
  const doubtful = snapshot.doubts.has(doubtKey(target));
  const renewals = countedRenewals(renewalsOver(snapshot.records, finding), doubtful);
  const folder = folderFor(
    stagesFor(draft.type, target.severity, renewals, target.severityOverridden),
  );
  const head = (await backend.branches()).get(CONFIG_BRANCH);
  if (head === undefined) throw new Refused('not-found');
  let number = await nextNumber(backend, head, now.getUTCFullYear());
  for (let left = TRIES; ; left -= 1, number += 1) {
    const id = idFor(now, number);
    const { fingerprint } = target;
    const repository = repositoryHash(target.repository);
    const change = {
      type: 'add' as const,
      path: requestPath({ folder, id, repository, fingerprint }),
      content: json(toRequestFile(id, target, draft, now)),
    };
    const title = titleOf(id, target);
    try {
      // Only one person can create this branch, so the number is not repeated.
      await backend.push({ branch: branchOf(id), base: head, message: title, changes: [change] });
    } catch (error) {
      if (error instanceof BranchMoved && left > 1) continue;
      throw error;
    }
    await open(backend, {
      branch: branchOf(id),
      title,
      description: describePull(target, draft),
    });
    return id;
  }
}

/** Without the pull request nobody would see the branch, and its answer can get lost. */
async function open(backend: Backend, pull: Parameters<Backend['openPull']>[0]): Promise<void> {
  try {
    await backend.openPull(pull);
  } catch (error) {
    const there = (await backend.pulls().catch(() => [])).some(
      (p) => p.branch === pull.branch && p.status === 'active',
    );
    if (there) return;
    if (error instanceof AdoError && error.status < 500) throw error;
    await backend.openPull(pull);
  }
}

/** The branch now, or a refusal when it is not what this person read. */
async function sameAsRead(backend: Backend, pullId: number, branch: string, commit: string) {
  const [pull, branches] = await Promise.all([backend.pull(pullId), backend.branches()]);
  if (pull.status !== 'active' || branches.get(branch) !== commit) {
    throw new Refused('changed-meanwhile');
  }
}

/** The answer to the changes that were asked. A push drops the votes: everyone reads it again. */
export async function resubmitRequest(
  backend: Backend,
  snapshot: Snapshot,
  record: RequestRecord,
  draft: RequestDraft,
  now: Date,
): Promise<void> {
  const { file, path, pull, commit, request, finding } = record;
  const { renewals } = request;
  if (finding === undefined) throw new Refused('finding-closed');
  const { target } = finding;
  rules(() => checkResubmit(record.request, draft, target, actorOf(snapshot), now));
  await sameAsRead(backend, pull.id, pull.branch, commit);
  const { id } = file;
  const folder = folderFor(
    stagesFor(draft.type, target.severity, renewals, target.severityOverridden),
  );
  const repository = repositoryHash(target.repository);
  const next = requestPath({ folder, id, repository, fingerprint: target.fingerprint });
  const content = json({ ...toRequestFile(id, target, draft, now), createdAt: file.createdAt });
  await backend.push({
    ...{ branch: pull.branch, base: commit, message: `${id}: answer to the changes` },
    changes:
      next === path
        ? [{ type: 'edit', path, content }]
        : [
            { type: 'delete', path },
            { type: 'add', path: next, content },
          ],
  });
}

/* Deciding */

const VOTES = { approve: 10, 'request-changes': -5, reject: -10 } as const;

export async function decideRequest(
  backend: Backend,
  snapshot: Snapshot,
  record: RequestRecord,
  action: Exclude<Decision, 'revoke'>,
  comment: string | undefined,
  now: Date,
): Promise<void> {
  const current = record.finding?.target;
  rules(() =>
    checkDecision(record.request, action, actorOf(snapshot), {
      comment,
      now,
      current: current && {
        severity: current.severity,
        ...(current.severityOverridden === undefined ? {} : { severityOverridden: true }),
      },
    }),
  );
  if (action === 'approve' && (record.extra || record.misleading)) throw new Refused('wrong-state');
  const { pull, commit } = record;
  await sameAsRead(backend, pull.id, pull.branch, commit);
  if (comment !== undefined) {
    await backend.comment(pull.id, escapeMarkdown(comment));
    // Again, as close to the vote as possible. A push after it drops the vote (branch policy).
    await sameAsRead(backend, pull.id, pull.branch, commit);
  }
  if (action !== 'withdraw') await backend.vote(pull.id, VOTES[action]);
  if (action === 'withdraw' || action === 'reject') await backend.abandon(pull.id);
}

/** Asks to revoke: the file of the request stays, and another one says that it no longer counts. */
export async function revokeRequest(
  backend: Backend,
  snapshot: Snapshot,
  record: RequestRecord,
  reason: string,
  now: Date,
): Promise<void> {
  if (!canRevoke(record, snapshot)) throw new Refused('wrong-state');
  const { id } = record.file;
  const branches = await backend.branches();
  const base = branches.get(CONFIG_BRANCH);
  if (base === undefined) throw new Refused('not-found');
  const content = json({ schemaVersion: 1, id, reason, revokedAt: now.toISOString() });
  for (let attempt = 1, left = TRIES; ; attempt += 1) {
    const branch = revocationBranch(id, attempt);
    if (branches.has(branch)) continue;
    try {
      await backend.push({
        ...{ branch, base, message: `${id}: revoke` },
        changes: [{ type: 'add', path: revocationPath(id), content }],
      });
    } catch (error) {
      left -= 1;
      if (error instanceof BranchMoved && left > 0) continue;
      throw error;
    }
    await open(backend, {
      branch,
      title: `${id}: revoke`,
      description: `- **Reason:** ${escapeMarkdown(reason)}\n\nWhen it is completed, the next scan stops applying ${id}.`,
    });
    return;
  }
}

export async function decideRevocation(
  backend: Backend,
  snapshot: Snapshot,
  record: RequestRecord,
  action: 'approve' | 'reject',
  comment: string,
): Promise<void> {
  const { revocation } = record;
  if (revocation === undefined || !canDecideRevocation(record, snapshot)) {
    throw new Refused('wrong-state');
  }
  if (action === 'approve' && revocation.extra) throw new Refused('wrong-state');
  const { pull, commit } = revocation;
  await sameAsRead(backend, pull.id, pull.branch, commit);
  await backend.comment(pull.id, escapeMarkdown(comment));
  await sameAsRead(backend, pull.id, pull.branch, commit);
  await backend.vote(pull.id, VOTES[action]);
  if (action === 'reject') await backend.abandon(pull.id);
}
