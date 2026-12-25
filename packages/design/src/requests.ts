// What the screens of exceptions say, without drawing anything. The rules come from core, the same
// ones the API applies; these types are the least each screen needs, wherever the data comes from.
import {
  EXCEPTION_TYPES,
  commentSchema,
  daysUntil,
  draftSchema,
  type Approval,
  type Decision,
  type ExceptionType,
  type RequestAction,
  type RequestDraft,
  type RequestErrorCode,
  type RequestPhase,
  type RequestState,
  type RequestTarget,
} from '@shiftguard/core/requests';
import type { Role } from '@shiftguard/core/roles';

export type {
  Decision,
  ExceptionType,
  RequestAction,
  RequestDraft,
  RequestPhase,
  RequestState,
  RequestTarget,
};
export type Stage = Approval['stage'];

/** A request as the lists show it. */
export interface RequestRow {
  id: string;
  phase: RequestPhase;
  type: ExceptionType;
  expires: string;
  daysLeft: number;
  target: RequestTarget;
  requester: string;
  mine: boolean;
  waitsForMe: boolean;
}

export interface RequestStage {
  stage: Stage;
  by?: string | undefined;
  at?: string | undefined;
}

export interface RequestChange {
  requestId: string;
  seq: number;
  at: string;
  by: string;
  roles: readonly Role[];
  action: RequestAction;
  from?: RequestState | undefined;
  to: RequestState;
  comment?: string | undefined;
}

export interface TypeOption {
  type: ExceptionType;
  maxDays: number;
  stages: readonly Stage[];
}

export const STAGE_ROLES = {
  security: 'SecurityApprover',
  risk: 'RiskOwner',
} as const satisfies Record<Stage, Role>;

/** In the order a request goes through them. */
export const REQUEST_PHASES = [
  'pending-security',
  'pending-risk',
  'changes-requested',
  'approved',
  'expiring-soon',
  'expired',
  'rejected',
  'withdrawn',
  'revoked',
] as const satisfies readonly RequestPhase[];

export const REQUEST_VIEWS = ['waiting', 'mine', 'all'] as const;
export type RequestView = (typeof REQUEST_VIEWS)[number];

export function rowsOf<T extends RequestRow>(rows: readonly T[], view: RequestView): T[] {
  return rows.filter((r) => view === 'all' || (view === 'mine' ? r.mine : r.waitsForMe));
}

export type StepStatus = 'done' | 'now' | 'no' | 'next' | 'again' | 'none';
export interface Step extends RequestStage {
  status: StepStatus;
}

/** Each approval, and which one is being waited for or closed the request. */
export function stepsOf(
  phase: RequestPhase,
  stages: readonly RequestStage[],
  events: readonly RequestChange[] = [],
): Step[] {
  const rejection = events.find((e) => e.action === 'reject');
  const pending = phase === 'pending-security' || phase === 'pending-risk';
  let reached = false;
  return stages.map((s): Step => {
    // The answer is another text: whoever approved this one has to read it again.
    if (phase === 'changes-requested') return { stage: s.stage, status: 'again' };
    if (s.by !== undefined) return { ...s, status: 'done' };
    const first = !reached;
    reached = true;
    if (first && phase === 'rejected') {
      return { stage: s.stage, by: rejection?.by, at: rejection?.at, status: 'no' };
    }
    if (pending) return { ...s, status: first ? 'now' : 'next' };
    return { ...s, status: 'none' };
  });
}

/* The form */

export const DRAFT_FIELDS = [
  'reason',
  'evidence',
  'impact',
  'controls',
  'owner',
  'ticket',
  'expires',
] as const;
export type DraftField = (typeof DRAFT_FIELDS)[number];
/** What is written so far: it keeps the fields of a type when the person tries another one. */
export type DraftForm = Record<DraftField, string> & { type: ExceptionType | '' };

export const EMPTY_DRAFT: DraftForm = {
  type: '',
  reason: '',
  evidence: '',
  impact: '',
  controls: '',
  owner: '',
  ticket: '',
  expires: '',
};

export const toForm = (draft: RequestDraft): DraftForm => ({ ...EMPTY_DRAFT, ...draft });

/** Something kept before, by this page or an older one: only what is still understood. */
export function readForm(value: unknown): DraftForm | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const saved = new Map(Object.entries(value));
  const form = { ...EMPTY_DRAFT };
  for (const field of DRAFT_FIELDS) {
    const text: unknown = saved.get(field);
    if (typeof text === 'string') form[field] = text;
  }
  return { ...form, type: EXCEPTION_TYPES.find((x) => x === saved.get('type')) ?? '' };
}

const FIELDS: Record<ExceptionType, readonly DraftField[]> = {
  'false-positive': ['reason', 'evidence', 'expires'],
  'remediation-pending': ['reason', 'owner', 'ticket', 'expires'],
  'risk-acceptance': ['reason', 'impact', 'controls', 'owner', 'ticket', 'expires'],
};
export const fieldsOf = (type: ExceptionType): readonly DraftField[] => FIELDS[type];

/** A day so many days from today, in UTC, as the API counts them. */
export const dayFrom = (now: Date, days: number): string =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days))
    .toISOString()
    .slice(0, 10);

export type Problem =
  { code: 'empty' | 'url' | 'date' } | { code: 'short'; n: number } | { code: 'long'; n: number };
export type Problems = Partial<Record<DraftField, Problem>>;

/** The least each text needs. Core refuses the same (test/requests.test.ts), without the number. */
const LEAST = {
  reason: 10,
  evidence: 20,
  impact: 20,
  controls: 20,
  owner: 2,
  comment: 10,
} as const;

interface Issue {
  code: string;
  maximum?: unknown;
}
function problemOf(field: DraftField | 'comment', issue: Issue, text: string): Problem {
  if (text.trim() === '') return { code: 'empty' };
  if (issue.code === 'too_big') return { code: 'long', n: Number(issue.maximum) };
  if (field === 'expires') return { code: 'date' };
  return field === 'ticket' ? { code: 'url' } : { code: 'short', n: LEAST[field] };
}

/** The draft ready to send, or what is wrong with each field. */
export function checkForm(
  form: DraftForm,
  maxDays: number,
  now: Date,
): { draft: RequestDraft } | { problems: Problems } {
  const { type } = form;
  if (type === '') return { problems: {} };
  const parsed = draftSchema.safeParse({
    type,
    ...Object.fromEntries(FIELDS[type].map((field) => [field, form[field]])),
  });
  const problems: Problems = {};
  for (const issue of parsed.error?.issues ?? []) {
    const field = DRAFT_FIELDS.find((f) => f === issue.path[0]);
    if (field !== undefined) problems[field] ??= problemOf(field, issue, form[field]);
  }
  if (problems.expires === undefined) {
    const left = daysUntil(form.expires, now);
    if (left < 1 || left > maxDays) problems.expires = { code: 'date' };
  }
  return parsed.success && Object.keys(problems).length === 0
    ? { draft: parsed.data }
    : { problems };
}

/** Why a comment is not enough. A withdrawal may go without one. */
export function checkComment(action: Decision, comment: string): Problem | undefined {
  if (action === 'withdraw' && comment.trim() === '') return undefined;
  const issue = commentSchema.safeParse(comment).error?.issues[0];
  return issue === undefined ? undefined : problemOf('comment', issue, comment);
}

/* Errors */

const ERRORS = {
  forbidden: true,
  'own-request': true,
  'same-approver': true,
  'wrong-state': true,
  'comment-required': true,
  'secret-not-acceptable': true,
  'date-in-past': true,
  'too-long': true,
  'finding-closed': true,
  'finding-changed': true,
  'already-open': true,
  'already-approved': true,
  'changed-meanwhile': true,
  'invalid-request': true,
  'sample-data': true,
  'not-found': true,
  csrf: true,
  failed: true,
} as const satisfies Record<RequestErrorCode, true> & Record<string, true>;
export type RequestProblem = keyof typeof ERRORS;

/** The text of an error by its code; one this page does not know is a plain failure. */
export const requestProblem = (code: string | undefined): RequestProblem =>
  code !== undefined && Object.hasOwn(ERRORS, code) ? (code as RequestProblem) : 'failed';
