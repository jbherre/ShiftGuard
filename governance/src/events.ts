// The history of a request, told by its pull request: Azure DevOps keeps who voted and when.
import type { RequestChange, RequestState } from '@shiftguard/design';
import type { Role } from '@shiftguard/core/roles';
import type { Stage } from '@shiftguard/core/governance';
import { unescapeMarkdown } from './actions.js';
import { pool, sameId, type Backend, type Person, type PullNote } from './ports.js';
import type { RequestRecord, Snapshot } from './registry.js';

/** A comment belongs to the vote that follows it within this time. */
const TOGETHER_MS = 2 * 60_000;
const MAX_AUDIT = 50;
interface Approvers {
  security: readonly string[];
  risk: readonly string[];
}

export function eventsOf(
  record: RequestRecord,
  notes: readonly PullNote[],
  approvers: Approvers,
  revocation?: RequestRecord['revoked'],
): RequestChange[] {
  const { pull, stages, file } = record;
  const requestId = file.id;
  const events: RequestChange[] = [];
  const inTeam = (id: string, stage: Stage) =>
    approvers[stage].some((p) => sameId(p, id)) ||
    record.request.approvals.some((a) => a.stage === stage && sameId(a.subject, id));
  const rolesFor = (id: string): Role[] => {
    const roles: Role[] = [];
    if (inTeam(id, 'security')) roles.push('SecurityApprover');
    if (inTeam(id, 'risk')) roles.push('RiskOwner');
    return roles.length > 0 ? roles : ['Developer'];
  };
  let state: RequestState | undefined;
  const add = (
    action: RequestChange['action'],
    by: Person,
    at: string,
    to: RequestState,
    comment?: string,
  ) => {
    events.push({
      ...{ requestId, seq: events.length + 1, at, by: by.name, roles: rolesFor(by.id), action },
      ...{ from: state, to, comment },
    });
    state = to;
  };

  add('submit', pull.createdBy, pull.createdAt, 'pending-security');
  let approved = new Set<Stage>();
  const said = new Map<string, { at: string; text: string }>();
  const commentOf = (by: Person, at: string) => {
    const last = said.get(by.id);
    said.delete(by.id);
    if (last === undefined || Date.parse(at) - Date.parse(last.at) > TOGETHER_MS) return undefined;
    return unescapeMarkdown(last.text);
  };
  let rejected = false;
  for (const note of notes) {
    if (note.kind === 'comment') {
      said.set(note.by.id, note);
      continue;
    }
    if (note.kind === 'push') {
      // The first one is the request itself.
      if (Date.parse(note.at) <= Date.parse(pull.createdAt) + 1000) continue;
      approved = new Set();
      add('resubmit', note.by, note.at, 'pending-security');
      continue;
    }
    const roles = (['security', 'risk'] as const).filter((s) => inTeam(note.by.id, s));
    // The vote of someone without authority is not a decision, and 0 only takes one back.
    if (roles.length === 0 || note.vote === 0) continue;
    if (sameId(note.by.id, pull.createdBy.id)) continue;
    // Threads can be written by anyone; the list of who voted, only by voting.
    if (!pull.votes.some((v) => sameId(v.id, note.by.id))) continue;
    const comment = commentOf(note.by, note.at);
    if (note.vote > 0) {
      const next = stages.find((s) => !approved.has(s) && roles.includes(s));
      if (next === undefined) continue;
      approved.add(next);
      const left = stages.find((s) => !approved.has(s));
      add(
        'approve',
        note.by,
        note.at,
        left === undefined ? 'approved' : `pending-${left}`,
        comment,
      );
    } else if (note.vote === -10) {
      rejected = pull.status === 'abandoned';
      add('reject', note.by, note.at, rejected ? 'rejected' : 'changes-requested', comment);
    } else {
      add('request-changes', note.by, note.at, 'changes-requested', comment);
    }
  }
  if (pull.status === 'abandoned' && !rejected) {
    const at = pull.closedAt ?? pull.createdAt;
    add('withdraw', pull.createdBy, at, 'withdrawn', commentOf(pull.createdBy, at));
  }
  if (revocation !== undefined) {
    add('revoke', revocation.by, revocation.at, 'revoked', revocation.comment);
  }
  return events;
}

async function people(backend: Backend, { config }: Snapshot): Promise<Approvers> {
  const ids = async (team: string | undefined) =>
    team === undefined ? [] : (await backend.members(team).catch(() => [])).map((p) => p.id);
  const [security, risk] = await Promise.all([
    ids(config?.approvers.security.id),
    ids(config?.approvers.risk.id),
  ]);
  return { security, risk };
}

export async function historyOf(
  backend: Backend,
  snapshot: Snapshot,
  record: RequestRecord,
): Promise<RequestChange[]> {
  return one(backend, record, await people(backend, snapshot));
}

async function one(
  backend: Backend,
  record: RequestRecord,
  who: Approvers,
): Promise<RequestChange[]> {
  return eventsOf(record, await backend.notes(record.pull.id), who, record.revoked);
}

export async function audit(
  backend: Backend,
  snapshot: Snapshot,
): Promise<{ events: RequestChange[]; requests: number; all: number }> {
  const who = await people(backend, snapshot);
  const recent = snapshot.records.slice(0, MAX_AUDIT);
  const events = (await pool(recent, (r) => one(backend, r, who))).flat();
  events.sort((a, b) => b.at.localeCompare(a.at) || b.seq - a.seq);
  return { events, requests: recent.length, all: snapshot.records.length };
}
