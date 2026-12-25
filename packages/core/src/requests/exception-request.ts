// A request to accept a risk: what it must say, who has to approve it and how it moves
// (docs/security/exception-management.md). Pure: the API applies it, and the portal uses the same
// rules to say beforehand what will be asked. The caller stores the request and its event together.
import { z } from 'zod';
import { can, type Role } from '../access/roles.js';
import { isoDate } from '../config/schema.js';
import {
  EXPIRING_SOON_DAYS,
  FALSE_POSITIVE_ONLY_TOOLS,
  MAX_EXCEPTION_DAYS,
  daysUntil,
} from '../exceptions/rules.js';
import { EXCEPTION_TYPES, type ExceptionType } from '../model/finding.js';
import type { Severity } from '../severity/severity.js';

export { EXPIRING_SOON_DAYS, EXCEPTION_TYPES, daysUntil, type ExceptionType };

/** From the third renewal on, a risk owner decides too, whatever the severity. */
export const MAX_RENEWALS = 2;

/** Invisible characters do not count as an explanation. */
const text = (min: number) =>
  z
    .string()
    .trim()
    .max(1000)
    .refine((v) => v.replace(/\p{C}/gu, '').trim().length >= min);
const common = {
  reason: text(10),
  expires: isoDate,
};
const plan = {
  owner: z.string().trim().min(2).max(100),
  ticket: z
    .url({ protocol: /^https$/ })
    .max(500)
    // It ends in a file of the repository: no credentials inside.
    .refine((v) => {
      // Also called with what is not a link: a refusal, not an exception.
      if (!URL.canParse(v)) return false;
      const { username, password } = new URL(v);
      return username === '' && password === '';
    }),
};

/** What the person writes. The finding and its severity are never taken from here. */
export const draftSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('false-positive'), ...common, evidence: text(20) }),
  z.strictObject({ type: z.literal('remediation-pending'), ...common, ...plan }),
  z.strictObject({
    type: z.literal('risk-acceptance'),
    ...common,
    ...plan,
    impact: text(20),
    controls: text(20),
  }),
]);
export type RequestDraft = z.infer<typeof draftSchema>;

export const commentSchema = text(10);

export type RequestState =
  | 'pending-security'
  | 'pending-risk'
  | 'changes-requested'
  | 'approved'
  | 'rejected'
  | 'withdrawn'
  | 'revoked';

/** The state people see: an approved request also gets old. */
export type RequestPhase = RequestState | 'expiring-soon' | 'expired';

export type RequestAction =
  'submit' | 'resubmit' | 'approve' | 'request-changes' | 'reject' | 'withdraw' | 'revoke';

export interface Actor {
  /** Stable id of the account: an email can change or be reused. */
  subject: string;
  email: string;
  roles: readonly Role[];
}
type Person = Pick<Actor, 'subject' | 'email'>;

/** The finding as it was when the request was sent, taken from the reports. */
export interface RequestTarget {
  repository: string;
  pipeline: string;
  fingerprint: string;
  tool: string;
  ruleId: string;
  title: string;
  severity: Severity;
  /** The repository changed it in its own shiftguard.yml. */
  severityOverridden?: true;
  file?: string;
}

export interface Approval extends Person {
  stage: 'security' | 'risk';
  at: string;
}

export interface ExceptionRequest {
  id: string;
  kind: 'exception';
  /** Goes up with every change: two people cannot decide over the same one without knowing. */
  version: number;
  state: RequestState;
  requester: Person;
  target: RequestTarget;
  draft: RequestDraft;
  approvals: Approval[];
  renewals: number;
  /** The request this one renews. */
  renews?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RequestEvent {
  kind: 'exception';
  requestId: string;
  /** The version of the request that this event left. */
  seq: number;
  at: string;
  actor: Actor;
  action: RequestAction;
  from?: RequestState;
  to: RequestState;
  comment?: string;
  /** The request as it was left, so the trail explains itself. */
  request: ExceptionRequest;
}

export interface Change {
  request: ExceptionRequest;
  event: RequestEvent;
}

export type RequestErrorCode =
  | 'forbidden'
  | 'own-request'
  | 'same-approver'
  | 'wrong-state'
  | 'comment-required'
  | 'secret-not-acceptable'
  | 'date-in-past'
  | 'too-long'
  | 'finding-closed'
  | 'finding-changed'
  | 'already-open'
  | 'already-approved';

export class RequestError extends Error {
  constructor(readonly code: RequestErrorCode) {
    super(code);
  }
}

/** Types that a finding of this tool admits: a real secret is rotated, not accepted. */
export const typesFor = (tool: string): readonly ExceptionType[] =>
  FALSE_POSITIVE_ONLY_TOOLS.includes(tool) ? ['false-positive'] : EXCEPTION_TYPES;

export const maxDays = (type: ExceptionType, severity: Severity): number =>
  MAX_EXCEPTION_DAYS[type][severity];

/** `overridden`: a team cannot lower a severity to need fewer approvals. */
export function stagesFor(
  type: ExceptionType,
  severity: Severity,
  renewals = 0,
  overridden = false,
): readonly Approval['stage'][] {
  const risk =
    severity === 'critical' ||
    severity === 'high' ||
    type === 'risk-acceptance' ||
    overridden ||
    renewals > MAX_RENEWALS;
  return risk ? ['security', 'risk'] : ['security'];
}

export const requestStages = ({ draft, target, renewals }: ExceptionRequest) =>
  stagesFor(draft.type, target.severity, renewals, target.severityOverridden);

export function phaseOf(request: ExceptionRequest, now: Date): RequestPhase {
  if (request.state !== 'approved') return request.state;
  const left = daysUntil(request.draft.expires, now);
  if (left < 0) return 'expired';
  return left <= EXPIRING_SOON_DAYS ? 'expiring-soon' : 'approved';
}

const isOpen = (state: RequestState) =>
  state === 'pending-security' || state === 'pending-risk' || state === 'changes-requested';

function checkDraft(draft: RequestDraft, target: RequestTarget, now: Date): void {
  if (!typesFor(target.tool).includes(draft.type)) throw new RequestError('secret-not-acceptable');
  const left = daysUntil(draft.expires, now);
  if (left < 1) throw new RequestError('date-in-past');
  if (left > maxDays(draft.type, target.severity)) throw new RequestError('too-long');
}

const person = ({ subject, email }: Actor): Person => ({ subject, email });

/** Withdrawing or revoking one and asking again does not start the count over. */
export const renewalsAfter = (previous: ExceptionRequest | undefined): number =>
  (previous?.renewals ?? 0) +
  (previous?.state === 'approved' || previous?.state === 'revoked' ? 1 : 0);

/** `previous`: the last request over the same finding of the same repository. */
export function submit(
  input: { id: string; draft: RequestDraft; target: RequestTarget; previous?: ExceptionRequest },
  actor: Actor,
  now: Date,
): Change {
  if (!can(actor.roles, 'requests:create')) throw new RequestError('forbidden');
  const { id, draft, target, previous } = input;
  checkDraft(draft, target, now);
  if (previous !== undefined) {
    if (isOpen(previous.state)) throw new RequestError('already-open');
    if (phaseOf(previous, now) === 'approved') throw new RequestError('already-approved');
  }
  const renewed = previous?.state === 'approved' ? previous.id : undefined;
  const at = now.toISOString();
  const request: ExceptionRequest = {
    id,
    kind: 'exception',
    version: 1,
    state: 'pending-security',
    requester: person(actor),
    target,
    draft,
    approvals: [],
    renewals: renewalsAfter(previous),
    ...(renewed === undefined ? {} : { renews: renewed }),
    createdAt: at,
    updatedAt: at,
  };
  return {
    request,
    event: {
      kind: 'exception',
      requestId: id,
      seq: 1,
      at,
      actor,
      action: 'submit',
      to: request.state,
      request,
    },
  };
}

/** The requester answers what was asked. The approvals start over: the text is another one. */
export function resubmit(
  request: ExceptionRequest,
  draft: RequestDraft,
  target: RequestTarget,
  actor: Actor,
  now: Date,
): Change {
  if (!can(actor.roles, 'requests:create') || actor.subject !== request.requester.subject) {
    throw new RequestError('forbidden');
  }
  if (request.state !== 'changes-requested') throw new RequestError('wrong-state');
  checkDraft(draft, target, now);
  return change(request, 'resubmit', actor, now, {
    state: 'pending-security',
    draft,
    target,
    approvals: [],
  });
}

export type Decision = Exclude<RequestAction, 'submit' | 'resubmit'>;

/** Why this person cannot do it now, or undefined. The page asks the same as the API. */
export function refusal(
  request: ExceptionRequest,
  action: Decision,
  actor: Pick<Actor, 'subject' | 'roles'>,
  now: Date,
): RequestErrorCode | undefined {
  const { state, requester, approvals } = request;
  const own = actor.subject === requester.subject;
  if (action === 'withdraw') {
    if (!own) return 'forbidden';
    return isOpen(state) ? undefined : 'wrong-state';
  }
  if (!can(actor.roles, 'requests:decide')) return 'forbidden';
  if (action === 'revoke') {
    // Undoing an acceptance only lowers the risk, so the requester may do it too.
    return state === 'approved' && phaseOf(request, now) !== 'expired' ? undefined : 'wrong-state';
  }
  // Its requester may have left: otherwise nobody could ever ask again over that finding.
  if (action === 'reject' && state === 'changes-requested') {
    return own ? 'own-request' : undefined;
  }
  if (state !== 'pending-security' && state !== 'pending-risk') return 'wrong-state';
  if (!actor.roles.includes(state === 'pending-security' ? 'SecurityApprover' : 'RiskOwner')) {
    return 'forbidden';
  }
  if (own) return 'own-request';
  if (approvals.some((a) => a.subject === actor.subject)) return 'same-approver';
  return undefined;
}

export function decide(
  request: ExceptionRequest,
  action: Decision,
  actor: Actor,
  options: {
    comment?: string | undefined;
    /** The finding as it is now, or undefined when it is no longer open. */
    current: Pick<RequestTarget, 'severity' | 'severityOverridden'> | undefined;
    now: Date;
  },
): Change {
  const { comment, current, now } = options;
  const why = refusal(request, action, actor, now);
  if (why !== undefined) throw new RequestError(why);
  if (action !== 'withdraw' && comment === undefined) throw new RequestError('comment-required');

  if (action !== 'approve') {
    const to = {
      'request-changes': 'changes-requested',
      reject: 'rejected',
      withdraw: 'withdrawn',
      revoke: 'revoked',
    } as const;
    return change(request, action, actor, now, { state: to[action] }, comment);
  }

  // Nobody accepts a risk that is not the one described: it goes back to its requester.
  if (current === undefined) throw new RequestError('finding-closed');
  if (
    current.severity !== request.target.severity ||
    current.severityOverridden !== request.target.severityOverridden
  ) {
    throw new RequestError('finding-changed');
  }
  checkDraft(request.draft, request.target, now);
  const stage = request.state === 'pending-security' ? 'security' : 'risk';
  const state =
    stage === 'security' && requestStages(request).includes('risk') ? 'pending-risk' : 'approved';
  const approval = { ...person(actor), stage, at: now.toISOString() } as const;
  return change(
    request,
    action,
    actor,
    now,
    { state, approvals: [...request.approvals, approval] },
    comment,
  );
}

function change(
  before: ExceptionRequest,
  action: RequestAction,
  actor: Actor,
  now: Date,
  patch: Partial<ExceptionRequest>,
  comment?: string,
): Change {
  const at = now.toISOString();
  const request = { ...before, ...patch, version: before.version + 1, updatedAt: at };
  return {
    request,
    event: {
      kind: 'exception',
      requestId: before.id,
      seq: request.version,
      at,
      actor,
      action,
      from: before.state,
      to: request.state,
      ...(comment === undefined ? {} : { comment }),
      request,
    },
  };
}

/**
 * The entry for shiftguard.yml. It names roles, not people: the file may be public, and the id
 * leads to who approved it. A JSON string is also a YAML one, whatever it contains.
 */
export function toYaml({ id, draft, target, approvals }: ExceptionRequest): string {
  const roles = approvals.map((a) => (a.stage === 'security' ? 'SecurityApprover' : 'RiskOwner'));
  return [
    'exceptions:',
    `  - id: ${id}`,
    `    type: ${draft.type}`,
    '    scope:',
    `      fingerprint: ${JSON.stringify(target.fingerprint)}`,
    `    reason: ${JSON.stringify(draft.reason)}`,
    `    approvedBy: [${roles.join(', ')}]`,
    ...('ticket' in draft ? [`    ticket: ${JSON.stringify(draft.ticket)}`] : []),
    `    expires: ${JSON.stringify(draft.expires)}`,
    '',
  ].join('\n');
}
