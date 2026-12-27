// Requests, decisions and their trail, over any store. No Node or AWS here: the public demo runs
// this same code in the browser. The rules are in core; this finds the facts they need.
import {
  EXPIRING_SOON_DAYS,
  RequestError,
  commentSchema,
  daysUntil,
  decide,
  draftSchema,
  maxDays,
  phaseOf,
  refusal,
  renewalsAfter,
  requestStages,
  resubmit,
  stagesFor,
  submit,
  typesFor,
  type Actor,
  type Change,
  type Decision,
  type ExceptionRequest,
  type RequestEvent,
  type RequestTarget,
} from '@shiftguard/core/requests';
import { bySeverity } from '@shiftguard/core/metrics';
import { acceptedRisk } from '@shiftguard/core/accepted-risk';
import { can } from '@shiftguard/core/roles';
import { z } from 'zod';
import { HttpError } from './errors.js';
import type { DataStore } from './reads.js';
import { repositoryOf } from './repositories.js';

export interface RequestStore {
  listRequests: () => Promise<ExceptionRequest[]>;
  getRequest: (id: string) => Promise<ExceptionRequest | undefined>;
  /** The last request over a finding of a repository. */
  lastRequest: (repository: string, fingerprint: string) => Promise<ExceptionRequest | undefined>;
  /** Consecutive within the year, never repeated. */
  nextNumber: (year: number) => Promise<number>;
  /**
   * Stores the request and its event together, or nothing. False when someone else changed it
   * first: the stored version is not the previous one or, for a new request, the last one over
   * the finding is no longer `previous`.
   */
  saveChange: (change: Change, previous?: string) => Promise<boolean>;
  listEvents: (id: string) => Promise<RequestEvent[]>;
  /** Of every request, newest first. */
  latestEvents: (limit: number) => Promise<RequestEvent[]>;
}

export interface RequestDeps {
  store: DataStore & RequestStore;
  now: () => Date;
}

export interface Call {
  query: URLSearchParams;
  body: unknown;
  actor: Actor;
}

const id = z.string().regex(/^EXC-\d{4}-\d{4,6}$/);
const createBody = z.strictObject({
  pipeline: z.string().min(1).max(300),
  fingerprint: z.string().regex(/^[a-f0-9]{32}$/),
  draft: draftSchema,
});
const version = z.number().int().min(1);
const resubmitBody = z.strictObject({ id, version, draft: draftSchema });
const decideBody = z.strictObject({
  id,
  version,
  action: z.enum(['approve', 'request-changes', 'reject', 'withdraw', 'revoke']),
  comment: commentSchema.optional(),
});

/** What a page can do with a request; the API asks the same again when it is done. */
const DECISIONS: readonly Decision[] = [
  'approve',
  'request-changes',
  'reject',
  'withdraw',
  'revoke',
];
const EVENTS = 200;

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, 'invalid-request');
  return result.data;
}

const FORBIDDEN = new Set(['forbidden', 'own-request', 'same-approver']);
const INVALID = new Set(['comment-required', 'secret-not-acceptable', 'date-in-past', 'too-long']);

/** The rule that was broken reaches the page, which explains it; the rest are conflicts. */
function applyRules(run: () => Change): Change {
  try {
    return run();
  } catch (error) {
    if (!(error instanceof RequestError)) throw error;
    const { code } = error;
    throw new HttpError(FORBIDDEN.has(code) ? 403 : INVALID.has(code) ? 400 : 409, code);
  }
}

/** Never the subject of other people: only what a page shows. */
function summary(request: ExceptionRequest, actor: Actor, now: Date) {
  const { subject } = actor;
  const { draft, target, requester, approvals } = request;
  const actions = DECISIONS.filter((a) => refusal(request, a, actor, now) === undefined);
  return {
    id: request.id,
    version: request.version,
    phase: phaseOf(request, now),
    type: draft.type,
    expires: draft.expires,
    daysLeft: daysUntil(draft.expires, now),
    target,
    requester: requester.email,
    mine: requester.subject === subject,
    /** It waits for a decision that this person can take. */
    waitsForMe: actions.includes('approve'),
    renewals: request.renewals,
    stages: requestStages(request).map((stage) => {
      const approval = approvals.find((a) => a.stage === stage);
      return { stage, by: approval?.email, at: approval?.at };
    }),
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  };
}
export type RequestSummary = ReturnType<typeof summary>;

function eventView({ requestId, seq, at, actor, action, from, to, comment }: RequestEvent) {
  return { requestId, seq, at, by: actor.email, roles: actor.roles, action, from, to, comment };
}
export type RequestEventView = ReturnType<typeof eventView>;

async function load(store: RequestStore, wanted: string): Promise<ExceptionRequest> {
  const request = await store.getRequest(wanted);
  if (request === undefined) throw new HttpError(404, 'not-found');
  return request;
}

const STATUS = { active: 0, suppressed: 1, fixed: 2 } as const;

/**
 * The finding now, over every pipeline of the repository: open if it is in any, and with the worst
 * severity that any gives it, because the exception will apply to all of them.
 */
async function findNow(store: DataStore, repository: string, fingerprint: string) {
  const pipelines = (await store.listPipelines()).filter((p) => repositoryOf(p).id === repository);
  const rows = (
    await Promise.all(pipelines.map((p) => store.getFinding(p.pipeline, fingerprint)))
  ).filter((f) => f !== undefined);
  const [first] = rows.sort((a, b) => STATUS[a.status] - STATUS[b.status]);
  if (first === undefined) return undefined;
  const [worst = first] = rows
    .filter((f) => first.status === 'fixed' || f.status !== 'fixed')
    .sort((a, b) => bySeverity(a.severity, b.severity));
  // Said only when every pipeline that still has it applies the same one.
  const applied = new Set(rows.filter((f) => f.status !== 'fixed').map((f) => f.exceptionId));
  const { exceptionId, ...finding } = worst;
  return {
    ...finding,
    ...(exceptionId !== undefined && applied.size === 1 ? { exceptionId } : {}),
    status: first.status,
    severityOverridden: rows.some((f) => f.status !== 'fixed' && f.severitySource === 'override'),
  };
}

type FindingNow = NonNullable<Awaited<ReturnType<typeof findNow>>>;

const severityOf = ({ severity, severityOverridden }: FindingNow) => ({
  severity,
  ...(severityOverridden ? { severityOverridden } : {}),
});

function targetOf(repository: string, f: FindingNow): RequestTarget {
  const { pipeline, fingerprint, tool, ruleId, title, file } = f;
  return {
    ...{ repository, pipeline, fingerprint, tool, ruleId, title },
    ...severityOf(f),
    ...(file === undefined ? {} : { file }),
  };
}

const isOpen = (f: FindingNow | undefined): f is FindingNow =>
  f !== undefined && f.status !== 'fixed';

export async function listRequests({ store, now }: RequestDeps, { actor }: Call) {
  const at = now();
  const items = (await store.listRequests())
    .map((r) => summary(r, actor, at))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
  return { items };
}
export type RequestList = Awaited<ReturnType<typeof listRequests>>;

export async function getAcceptedRisk({ store, now }: RequestDeps) {
  return acceptedRisk(await store.listRequests(), now());
}

export async function getRequest({ store, now }: RequestDeps, { query, actor }: Call) {
  const request = await load(store, parse(id, query.get('id')));
  const [events, finding] = await Promise.all([
    store.listEvents(request.id),
    findNow(store, request.target.repository, request.target.fingerprint),
  ]);
  const at = now();
  return {
    ...summary(request, actor, at),
    draft: request.draft,
    renews: request.renews,
    actions: DECISIONS.filter((a) => refusal(request, a, actor, at) === undefined),
    canResubmit:
      request.state === 'changes-requested' &&
      request.requester.subject === actor.subject &&
      can(actor.roles, 'requests:create'),
    /** What the reports say today. */
    finding: finding && {
      status: finding.status,
      severity: finding.severity,
      /** The pipeline applies this exception, not another one over the same finding. */
      applied: finding.status === 'suppressed' && finding.exceptionId === request.id,
    },
    events: events.sort((a, b) => a.seq - b.seq).map(eventView),
  };
}
export type RequestDetail = Awaited<ReturnType<typeof getRequest>>;

/** Before asking: what this finding admits, for how long and who will decide. */
export async function requestOptions({ store, now }: RequestDeps, { query }: Call) {
  const wanted = parse(createBody.pick({ pipeline: true, fingerprint: true }), {
    pipeline: query.get('pipeline'),
    fingerprint: query.get('fingerprint'),
  });
  const { target, previous } = await facts(store, wanted.pipeline, wanted.fingerprint);
  const at = now();
  const phase = previous && phaseOf(previous, at);
  const renewals = renewalsAfter(previous);
  return {
    target,
    /** Set when there is one already: it must end, or be near its end, before asking again. */
    current:
      previous !== undefined &&
      phase !== undefined &&
      ['pending-security', 'pending-risk', 'changes-requested', 'approved'].includes(phase)
        ? { id: previous.id, phase }
        : undefined,
    renews: previous?.state === 'approved' ? previous.id : undefined,
    renewals,
    types: typesFor(target.tool).map((type) => ({
      type,
      maxDays: maxDays(type, target.severity),
      stages: stagesFor(type, target.severity, renewals, target.severityOverridden),
    })),
  };
}
export type RequestOptions = Awaited<ReturnType<typeof requestOptions>>;

async function facts(store: DataStore & RequestStore, pipeline: string, fingerprint: string) {
  const from = (await store.listPipelines()).find((p) => p.pipeline === pipeline);
  if (from === undefined) throw new HttpError(404, 'not-found');
  const repository = repositoryOf(from).id;
  const [finding, previous] = await Promise.all([
    findNow(store, repository, fingerprint),
    store.lastRequest(repository, fingerprint),
  ]);
  if (finding === undefined) throw new HttpError(404, 'not-found');
  if (!isOpen(finding)) throw new HttpError(409, 'finding-closed');
  return { target: targetOf(repository, finding), previous };
}

export async function createRequest({ store, now }: RequestDeps, { body, actor }: Call) {
  const { pipeline, fingerprint, draft } = parse(createBody, body);
  const { target, previous } = await facts(store, pipeline, fingerprint);
  const at = now();
  const build = (number: string) =>
    applyRules(() =>
      submit(
        {
          id: `EXC-${String(at.getUTCFullYear())}-${number}`,
          draft,
          target,
          ...(previous === undefined ? {} : { previous }),
        },
        actor,
        at,
      ),
    );
  // Checked before taking a number: a refused request leaves no gap.
  build('0000');
  const number = await store.nextNumber(at.getUTCFullYear());
  return save(store, build(String(number).padStart(4, '0')), previous?.id);
}

export async function resubmitRequest({ store, now }: RequestDeps, { body, actor }: Call) {
  const wanted = parse(resubmitBody, body);
  const request = await loadVersion(store, wanted);
  const { repository, fingerprint } = request.target;
  const finding = await findNow(store, repository, fingerprint);
  if (!isOpen(finding)) throw new HttpError(409, 'finding-closed');
  return save(
    store,
    applyRules(() => resubmit(request, wanted.draft, targetOf(repository, finding), actor, now())),
  );
}

export async function decideRequest({ store, now }: RequestDeps, { body, actor }: Call) {
  const wanted = parse(decideBody, body);
  const request = await loadVersion(store, wanted);
  const finding = await findNow(store, request.target.repository, request.target.fingerprint);
  const current = isOpen(finding) ? severityOf(finding) : undefined;
  return save(
    store,
    applyRules(() =>
      decide(request, wanted.action, actor, { comment: wanted.comment, current, now: now() }),
    ),
  );
}

/** Nobody decides over something other than what their page shows. */
async function loadVersion(store: RequestStore, wanted: { id: string; version: number }) {
  const request = await load(store, wanted.id);
  if (request.version !== wanted.version) throw new HttpError(409, 'changed-meanwhile');
  return request;
}

async function save(store: RequestStore, change: Change, previous?: string) {
  if (!(await store.saveChange(change, previous))) throw new HttpError(409, 'changed-meanwhile');
  const { id: saved, version: now, state } = change.request;
  return { id: saved, version: now, state };
}

export async function listAudit({ store }: RequestDeps) {
  return { items: (await store.latestEvents(EVENTS)).map(eventView), limit: EVENTS };
}
export type AuditList = Awaited<ReturnType<typeof listAudit>>;

export { EXPIRING_SOON_DAYS };

/** In memory: the public demo, the sample, local development and the tests. */
export function memoryRequests(initial: readonly Change[] = []): RequestStore {
  const requests = new Map<string, ExceptionRequest>();
  const last = new Map<string, string>();
  const events: RequestEvent[] = [];
  const key = ({ repository, fingerprint }: { repository: string; fingerprint: string }) =>
    `${repository}\n${fingerprint}`;
  const put = ({ request, event }: Change) => {
    requests.set(request.id, request);
    if (request.version === 1) last.set(key(request.target), request.id);
    events.push(event);
  };
  initial.forEach(put);
  const highest = (year: number) =>
    Math.max(
      0,
      ...[...requests.keys()]
        .filter((r) => r.startsWith(`EXC-${String(year)}-`))
        .map((r) => Number(r.split('-')[2])),
    );
  return {
    listRequests: () => Promise.resolve([...requests.values()]),
    getRequest: (wanted) => Promise.resolve(requests.get(wanted)),
    lastRequest: (repository, fingerprint) =>
      Promise.resolve(requests.get(last.get(key({ repository, fingerprint })) ?? '')),
    nextNumber: (year) => Promise.resolve(highest(year) + 1),
    saveChange: (change, previous) => {
      const { request } = change;
      const free =
        request.version === 1
          ? last.get(key(request.target)) === previous && !requests.has(request.id)
          : requests.get(request.id)?.version === request.version - 1;
      if (free) put(change);
      return Promise.resolve(free);
    },
    listEvents: (wanted) => Promise.resolve(events.filter((e) => e.requestId === wanted)),
    latestEvents: (limit) =>
      Promise.resolve([...events].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit)),
  };
}
