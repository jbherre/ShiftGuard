// The accepted risk, as docs/METRICS.md §2.5 defines it. The history is in the requests themselves,
// so any past day can be calculated and there is nothing to store every night.
import { noFindings, type SeverityCounts } from '../metrics/posture.js';
import type { ExceptionType } from '../model/finding.js';
import type { Severity } from '../severity/severity.js';
import type { ExceptionRequest } from './exception-request.js';

/** What a finding of each severity weighs in the risk debt. */
export const RISK_WEIGHT: Readonly<Record<Severity, number>> = {
  critical: 10,
  high: 5,
  medium: 2,
  low: 0.5,
  info: 0,
};
export const RISK_DAYS = 90;
/** Business days to decide a request, in the middle of the list. */
export const DECISION_TARGET_DAYS = 2;
const WEEKS = Math.floor(RISK_DAYS / 7);
const TOP = 5;
const DAY = 86_400_000;

export interface AcceptedRisk {
  debt: number;
  active: SeverityCounts;
  byType: Record<ExceptionType, number>;
  /** 90 % of the active ones have applied for these days or less, renewals included. */
  ageP90Days?: number;
  /** Active ones that renew a previous one. */
  renewed: number;
  /** Requests decided in the last RISK_DAYS, and the median of business days that it took. */
  decided: number;
  decisionDays?: number;
  /** Active ones now and at the same time of each previous week, oldest first. */
  trend: { day: string; counts: SeverityCounts }[];
  repositories: { repository: string; count: number; debt: number }[];
  /** Rules with the most false positives: the ones to tune. */
  falsePositives: { tool: string; ruleId: string; title: string; count: number }[];
}

const approvedAt = ({ state, approvals }: ExceptionRequest): number | undefined => {
  const at = state === 'approved' || state === 'revoked' ? approvals.at(-1)?.at : undefined;
  return at === undefined ? undefined : Date.parse(at);
};

/** The ones that applied at that moment. While a renewal overlaps, the finding counts once. */
function activeAt(requests: readonly ExceptionRequest[], moment: number): ExceptionRequest[] {
  const byFinding = new Map<string, { since: number; request: ExceptionRequest }>();
  for (const request of requests) {
    const since = approvedAt(request);
    if (since === undefined || since > moment) continue;
    // Its last day counts whole.
    if (moment >= Date.parse(request.draft.expires) + DAY) continue;
    if (request.state === 'revoked' && Date.parse(request.updatedAt) <= moment) continue;
    const finding = `${request.target.repository}\n${request.target.fingerprint}`;
    const other = byFinding.get(finding);
    if (other === undefined || other.since < since) byFinding.set(finding, { since, request });
  }
  return [...byFinding.values()].map((v) => v.request);
}

function bySeverity(requests: readonly ExceptionRequest[]): SeverityCounts {
  const counts = noFindings();
  for (const { target } of requests) counts[target.severity] += 1;
  return counts;
}

const debtOf = (requests: readonly ExceptionRequest[]) =>
  requests.reduce((sum, { target }) => sum + RISK_WEIGHT[target.severity], 0);

/** The value that this part of the list does not exceed. */
function percentile(values: readonly number[], part: number): number | undefined {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * part) - 1];
}

/** Days between two moments, without Saturdays and Sundays (UTC). */
export function businessDays(from: number, to: number): number {
  let total = 0;
  for (let start = from; start < to;) {
    const end = Math.min(to, (Math.floor(start / DAY) + 1) * DAY);
    const weekday = new Date(start).getUTCDay();
    if (weekday !== 0 && weekday !== 6) total += end - start;
    start = end;
  }
  return total / DAY;
}

function groups<T>(items: readonly T[], key: (item: T) => string): T[][] {
  const found = new Map<string, T[]>();
  for (const item of items) found.set(key(item), [...(found.get(key(item)) ?? []), item]);
  return [...found.values()];
}

export function acceptedRisk(requests: readonly ExceptionRequest[], now: Date): AcceptedRisk {
  const moment = now.getTime();
  const active = activeAt(requests, moment);
  const byId = new Map(requests.map((r) => [r.id, r]));
  /** Renewing does not make an accepted risk younger. */
  const firstApproval = (request: ExceptionRequest): number => {
    const before = byId.get(request.renews ?? '');
    return before === undefined ? (approvedAt(request) ?? moment) : firstApproval(before);
  };
  const byType = { 'false-positive': 0, 'remediation-pending': 0, 'risk-acceptance': 0 };
  for (const { draft } of active) byType[draft.type] += 1;

  const decisions = requests.flatMap((r) => {
    const at = r.state === 'rejected' ? Date.parse(r.updatedAt) : approvedAt(r);
    if (at === undefined || at < moment - RISK_DAYS * DAY) return [];
    return [businessDays(Date.parse(r.createdAt), at)];
  });
  const ageP90Days = percentile(
    active.map((r) => (moment - firstApproval(r)) / DAY),
    0.9,
  );
  const decisionDays = percentile(decisions, 0.5);

  return {
    debt: debtOf(active),
    active: bySeverity(active),
    byType,
    ...(ageP90Days === undefined ? {} : { ageP90Days }),
    renewed: active.filter((r) => r.renewals > 0).length,
    decided: decisions.length,
    ...(decisionDays === undefined ? {} : { decisionDays }),
    trend: Array.from({ length: WEEKS + 1 }, (_, i) => {
      const at = moment - (WEEKS - i) * 7 * DAY;
      return {
        day: new Date(at).toISOString().slice(0, 10),
        counts: bySeverity(activeAt(requests, at)),
      };
    }),
    repositories: groups(active, (r) => r.target.repository)
      .map((some) => ({
        repository: some[0]?.target.repository ?? '',
        count: some.length,
        debt: debtOf(some),
      }))
      .sort((a, b) => b.debt - a.debt || b.count - a.count)
      .slice(0, TOP),
    falsePositives: groups(
      active.filter((r) => r.draft.type === 'false-positive'),
      (r) => `${r.target.tool}\n${r.target.ruleId}`,
    )
      .flatMap((some) => {
        const [first] = some;
        if (first === undefined) return [];
        const { tool, ruleId, title } = first.target;
        return [{ tool, ruleId, title, count: some.length }];
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, TOP),
  };
}
