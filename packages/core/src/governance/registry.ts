// What an approved exception looks like outside the portal, and when a scan may trust it
// (docs/adr/0013-governance-modes.md). Two registries give the same facts: a repository of Azure
// DevOps, where the approvals are the votes of a pull request, and an S3 prefix written by AWS.
// Pure: the task and the hub read the facts; this says what they mean.
import { z } from 'zod';
import type { ExceptionEntry } from '../config/schema.js';
import { MAX_EXCEPTION_DAYS, daysUntil } from '../exceptions/rules.js';
import type { Finding } from '../model/finding.js';
import {
  MAX_RENEWALS,
  draftSchema,
  stagesFor,
  type Approval,
  type ExceptionRequest,
  type RequestDraft,
  type RequestState,
  type RequestTarget,
} from '../requests/exception-request.js';
import { SEVERITIES } from '../severity/severity.js';

/** Where approved exceptions are kept. None is inside the repository that they are about. */
export const GOVERNANCE_MODES = ['azure-devops', 'aws'] as const;
export type GovernanceMode = (typeof GOVERNANCE_MODES)[number];

export const CONFIG_REPOSITORY = 'shiftguard-config';
export const CONFIG_BRANCH = 'refs/heads/main';
export const CONFIG_FILE = '/shiftguard.json';
/** One branch per request: its name reserves the number, because it can only be created once. */
export const REQUEST_BRANCHES = 'refs/heads/exceptions/';

const ID = /^EXC-\d{4}-\d{4,6}$/;
const FINGERPRINT = /^[a-f0-9]{32}$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type Stage = Approval['stage'];

/* shiftguard.json */

const team = z.strictObject({
  id: z.string().regex(GUID),
  name: z.string().min(1).max(256),
});
export const governanceConfigSchema = z
  .strictObject({
    $schema: z.string().optional(),
    schemaVersion: z.literal(1),
    governance: z.literal('azure-devops'),
    /** Teams of the project. Their votes are what counts, never what a file says. */
    approvers: z.strictObject({ security: team, risk: team }),
    /** No repository can be laxer than this. */
    failOnSeverity: z.enum(['critical', 'high', 'medium']).optional(),
    /** Folders without code of its own. The one of each repository does not count. */
    exclude: z.array(z.string().min(1).max(200)).max(50).optional(),
  })
  .refine((c) => c.approvers.security.id !== c.approvers.risk.id, {
    path: ['approvers', 'risk'],
    error: 'must be another team: two approvals need two groups of people',
  });
export type GovernanceConfig = z.infer<typeof governanceConfigSchema>;

/* The files */

const text = (max: number) => z.string().min(1).max(max);
const targetSchema = z.strictObject({
  repository: text(800),
  pipeline: text(300),
  fingerprint: z.string().regex(FINGERPRINT),
  tool: text(50),
  ruleId: text(200),
  title: z.string().max(300),
  severity: z.enum(SEVERITIES),
  severityOverridden: z.literal(true).optional(),
  file: z.string().max(1024).optional(),
});

/** The request as a file. Who approves it is not here: a file can say anything. */
export const requestFileSchema = z.strictObject({
  schemaVersion: z.literal(1),
  id: z.string().regex(ID),
  target: targetSchema,
  draft: draftSchema,
  createdAt: z.iso.datetime(),
});
export type RequestFile = z.infer<typeof requestFileSchema>;

export const revocationSchema = z.strictObject({
  schemaVersion: z.literal(1),
  id: z.string().regex(ID),
  reason: text(1000),
  revokedAt: z.iso.datetime(),
});

/** What AWS publishes for the pipeline: the request with who approved it, without emails. */
export const publishedSchema = requestFileSchema.extend({
  requester: text(100),
  renewals: z.number().int().min(0),
  approvals: z
    .array(z.strictObject({ stage: z.enum(['security', 'risk']), by: text(100), at: text(40) }))
    .max(2),
});
export type PublishedException = z.infer<typeof publishedSchema>;

const targetOf = (t: z.infer<typeof targetSchema>): RequestTarget => {
  const { severityOverridden, file, ...rest } = t;
  return {
    ...rest,
    ...(severityOverridden === undefined ? {} : { severityOverridden }),
    ...(file === undefined ? {} : { file }),
  };
};
export const fileTarget = (file: Pick<RequestFile, 'target'>): RequestTarget =>
  targetOf(file.target);

export function toRequestFile(
  id: string,
  target: RequestTarget,
  draft: RequestDraft,
  now: Date,
): RequestFile {
  return { schemaVersion: 1, id, target, draft, createdAt: now.toISOString() };
}

/** `opaque` turns the id of an account into one that says nothing about the person. */
export function toPublished(
  request: ExceptionRequest,
  opaque: (subject: string) => string,
): PublishedException {
  const { id, target, draft, createdAt, requester, renewals, approvals } = request;
  return {
    schemaVersion: 1,
    ...{ id, target, draft, createdAt, renewals },
    requester: opaque(requester.subject),
    approvals: approvals.map(({ stage, subject, at }) => ({ stage, by: opaque(subject), at })),
  };
}

export type RequestFolder = 'one-approval' | 'two-approvals';
export interface RequestPath {
  folder: RequestFolder;
  id: string;
  /** repositoryHash of its repository. */
  repository: string;
  fingerprint: string;
}
export const folderFor = (stages: readonly Stage[]): RequestFolder =>
  stages.includes('risk') ? 'two-approvals' : 'one-approval';

/**
 * FNV-1a, 32 bits. Only to find the files of a repository without opening the others: what counts
 * is the name inside the file, so two repositories with the same value are not a problem.
 */
export function repositoryHash(repository: string): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(repository.toLowerCase())) {
    hash = Math.imul(hash ^ byte, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** With the repository and the finding in the name, a scan opens only the files it may use. */
export const requestPath = ({ folder, id, repository, fingerprint }: RequestPath): string =>
  `/requests/${folder}/${id}.${repository}.${fingerprint}.json`;
export const revocationPath = (id: string): string => `/revocations/${id}.json`;

const REQUEST_PATH =
  /^\/requests\/(one-approval|two-approvals)\/(EXC-\d{4}-\d{4,6})\.([a-f0-9]{8})\.([a-f0-9]{32})\.json$/;
export function parseRequestPath(path: string): RequestPath | undefined {
  const [, folder, id, repository, fingerprint] = REQUEST_PATH.exec(path) ?? [];
  if (id === undefined || repository === undefined || fingerprint === undefined) return undefined;
  return {
    ...{ folder: folder === 'two-approvals' ? folder : 'one-approval' },
    ...{ id, repository, fingerprint },
  };
}
/** A file whose name says something else would be left out of some searches. */
export const isNamedAs = ({ id, target }: RequestFile, path: RequestPath): boolean =>
  id === path.id &&
  target.fingerprint === path.fingerprint &&
  repositoryHash(target.repository) === path.repository;
export const parseRevocationPath = (path: string): string | undefined =>
  /^\/revocations\/(EXC-\d{4}-\d{4,6})\.json$/.exec(path)?.[1];

/** `<organization>/<project>/<repository>`; one of GitHub is the same from any project. */
export const repositoryKey = (from: {
  organization: string;
  project: string;
  repository: string;
  provider?: string | undefined;
}): string =>
  from.provider === 'github'
    ? `github.com/${from.repository}`
    : `${from.organization}/${from.project}/${from.repository}`;

/* The pull request */

export interface PullVote {
  id: string;
  name: string;
  /** 10 approved, 5 approved with suggestions, -5 waiting for the author, -10 rejected. */
  vote: number;
  /** The teams this vote was rolled up into, by Azure DevOps. */
  votedFor: readonly string[];
}
export interface PullFacts {
  status: 'active' | 'abandoned' | 'completed';
  createdBy: string;
  votes: readonly PullVote[];
  /** Someone completed it without meeting the branch policies. */
  bypassed: boolean;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const stagesOfVote = (v: PullVote, { approvers }: GovernanceConfig): Stage[] =>
  (['security', 'risk'] as const).filter((s) => v.votedFor.some((id) => same(id, approvers[s].id)));

export interface Approver {
  by: string;
  name: string;
  stages: readonly Stage[];
}
/** Who approved with authority. The vote of the requester does not count, whatever the policy. */
export const approversOf = (pull: PullFacts, config: GovernanceConfig): Approver[] =>
  pull.votes
    .filter((v) => v.vote >= 5 && !same(v.id, pull.createdBy))
    .map((v) => ({ by: v.id.toLowerCase(), name: v.name, stages: stagesOfVote(v, config) }))
    .filter((a) => a.stages.length > 0);

/** One person per stage, and never the same one twice. Undefined when it is not enough. */
export function assign(
  approvers: readonly Approver[],
  stages: readonly Stage[],
): ReadonlyMap<Stage, Approver> | undefined {
  const pick = (
    left: readonly Stage[],
    used: ReadonlySet<string>,
  ): [Stage, Approver][] | undefined => {
    const [stage, ...rest] = left;
    if (stage === undefined) return [];
    for (const a of approvers) {
      if (used.has(a.by) || !a.stages.includes(stage)) continue;
      const others = pick(rest, new Set([...used, a.by]));
      if (others !== undefined) return [[stage, a], ...others];
    }
    return undefined;
  };
  const found = pick(stages, new Set());
  return found && new Map(found);
}

/** The state of a request, read from its pull request. */
export function stateOf(
  pull: PullFacts,
  config: GovernanceConfig,
  stages: readonly Stage[],
  revoked: boolean,
): RequestState {
  if (revoked) return 'revoked';
  if (pull.status === 'completed') return 'approved';
  const said = (vote: number) =>
    pull.votes.some((v) => v.vote === vote && stagesOfVote(v, config).length > 0);
  if (pull.status === 'abandoned') return said(-10) ? 'rejected' : 'withdrawn';
  if (said(-5) || said(-10)) return 'changes-requested';
  const approved = approversOf(pull, config);
  const waitsForRisk =
    stages.includes('risk') && approved.some((a) => a.stages.includes('security'));
  return waitsForRisk ? 'pending-risk' : 'pending-security';
}

/* What a scan accepts */

/** An exception of a registry with the facts that nobody can write by hand. */
export interface RegisteredException {
  file: RequestFile;
  requester: string;
  approvers: readonly Approver[];
  /** How many approved ones over the same finding came before. Undefined when nobody can tell. */
  renewals: number | undefined;
  /** When it was approved, by the clock of the server. */
  approvedAt: string;
}

export interface Verified {
  entries: ExceptionEntry[];
  problems: string[];
}

interface Described {
  tool: string;
  ruleId: string;
  file?: string | undefined;
}

/**
 * Whether who approved read about this finding. Not the title: a scanner can change it, and the
 * rule and the file already say which one it is.
 */
export const describes = (target: Described, finding: Described): boolean =>
  target.tool === finding.tool && target.ruleId === finding.ruleId && target.file === finding.file;

const ROLE = { security: 'SecurityApprover', risk: 'RiskOwner' } as const;

/**
 * Turns what a registry has into exceptions the gate can apply. The severity is the one of this
 * scan, not the one the request says; whatever is not proven does not suppress anything.
 * That it has not expired is checked afterwards, by applyExceptions.
 */
export function verifyRegistered(
  registered: readonly RegisteredException[],
  findings: readonly Finding[],
  repository: string,
  now: Date,
): Verified {
  const entries: ExceptionEntry[] = [];
  const problems: string[] = [];
  for (const { file, requester, approvers, renewals, approvedAt } of registered) {
    const { id, target, draft } = file;
    // The names of Azure DevOps do not distinguish capital letters.
    if (!same(target.repository, repository)) continue;
    const finding = findings.find((f) => f.fingerprint === target.fingerprint);
    if (finding === undefined) continue;
    if (!describes(target, finding)) {
      problems.push(`${id} is not applied: it describes another finding than the one it covers`);
      continue;
    }
    const overridden = finding.severitySource === 'override' || target.severityOverridden === true;
    const stages = stagesFor(
      draft.type,
      finding.severity,
      renewals ?? MAX_RENEWALS + 1,
      overridden,
    );
    const people = approvers.filter((a) => !same(a.by, requester));
    if (assign(people, stages) === undefined) {
      const needs = stages.map((s) => ROLE[s]).join(' and ');
      const why =
        renewals === undefined
          ? ' with earlier requests that cannot be read'
          : renewals > MAX_RENEWALS
            ? `, renewal ${String(renewals)},`
            : '';
      const who = stages.length > 1 ? 'two different people, and not' : 'someone other than';
      problems.push(
        `${id} is not applied: a ${finding.severity} finding${why} needs the approval of ${needs}, ${who} the requester`,
      );
      continue;
    }
    // From the approval, not from today: otherwise one that is too long would start to apply by
    // itself when little time is left. Written so that a date that is not one does not pass.
    const most = MAX_EXCEPTION_DAYS[draft.type][finding.severity];
    if (!(daysUntil(draft.expires, new Date(approvedAt)) <= most)) {
      problems.push(
        `${id} is not applied: a ${draft.type} exception for a ${finding.severity} finding may last at most ${String(most)} days from its approval`,
      );
      continue;
    }
    entries.push({
      id,
      type: draft.type,
      scope: { fingerprint: target.fingerprint },
      reason: draft.reason,
      approvedBy: stages.map((s) => ROLE[s]),
      expires: draft.expires,
      ...('ticket' in draft ? { ticket: draft.ticket } : {}),
    });
  }
  return { entries: withoutReplaced(entries, now), problems };
}

/** The files stay forever: an expired one says nothing when there is a later one over the same. */
const withoutReplaced = (entries: readonly ExceptionEntry[], now: Date) =>
  entries.filter(
    (e) =>
      daysUntil(e.expires, now) >= 0 ||
      !entries.some(
        (o) =>
          'fingerprint' in e.scope &&
          'fingerprint' in o.scope &&
          o.scope.fingerprint === e.scope.fingerprint &&
          o.expires > e.expires,
      ),
  );

/* From one mode to the other */

/**
 * What is taken to the other mode. The approvals do not travel: whoever could write this file could
 * invent them. Each one is asked again there, and this copy says who had approved it.
 */
export const exportSchema = z.strictObject({
  schemaVersion: z.literal(1),
  exportedAt: z.iso.datetime(),
  from: z.enum(['azure-devops', 'aws']),
  exceptions: z
    .array(
      requestFileSchema.extend({
        requester: z.string().max(320),
        approvals: z
          .array(
            z.strictObject({
              stage: z.enum(['security', 'risk']),
              by: z.string().max(320),
              at: z.string().max(40),
            }),
          )
          .max(2),
      }),
    )
    .max(1000),
});
export type ExceptionExport = z.infer<typeof exportSchema>;
