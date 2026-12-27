// Which exceptions deserve an email today, and to whom (docs/security/exception-management.md §8).
import { daysUntil, type ExceptionRequest } from '@shiftguard/core/requests';

/** Days left at which people are warned. -1: it expired, and the finding blocks again. */
export const MILESTONES = [14, 7, 1, -1] as const;
/** A run that failed is made up for during these days; later, the warning is no longer news. */
const LATE_DAYS = 3;
const DAY = 86_400_000;

export interface Notice {
  /** One per exception, milestone and person: it is what is remembered as sent. */
  key: string;
  requestId: string;
  expires: string;
  daysLeft: number;
}

export interface Mail {
  to: string;
  notices: Notice[];
}

function milestoneOf(request: ExceptionRequest, now: Date): number | undefined {
  const { expires } = request.draft;
  const left = daysUntil(expires, now);
  const milestone = MILESTONES.filter((m) => left <= m).at(-1);
  if (milestone === undefined || milestone - left > LATE_DAYS) return undefined;
  // Approved with less time than that: whoever asked chose the date a moment ago.
  const approvedAt = request.approvals.at(-1)?.at;
  const day = new Date(Date.parse(`${expires}T00:00:00Z`) - milestone * DAY);
  if (approvedAt === undefined || daysUntil(approvedAt.slice(0, 10), day) >= 0) return undefined;
  return milestone;
}

/** One email per person, with all their exceptions. */
export function mailsFor(requests: readonly ExceptionRequest[], now: Date): Mail[] {
  const renewed = new Set(requests.filter((r) => r.state === 'approved').map((r) => r.renews));
  const mails = new Map<string, Mail>();
  for (const request of requests) {
    if (request.state !== 'approved' || renewed.has(request.id)) continue;
    const milestone = milestoneOf(request, now);
    if (milestone === undefined) continue;
    const { id, requester, approvals, draft } = request;
    // Who accepted the risk learns that it ended.
    const people = milestone < 0 ? [requester, ...approvals] : [requester];
    for (const { subject, email } of new Map(people.map((p) => [p.subject, p])).values()) {
      const mail = mails.get(subject) ?? { to: email, notices: [] };
      mail.notices.push({
        key: `${id}#${String(milestone)}#${subject}`,
        requestId: id,
        expires: draft.expires,
        daysLeft: daysUntil(draft.expires, now),
      });
      mails.set(subject, mail);
    }
  }
  return [...mails.values()];
}

const when = (left: number): [string, string] => {
  if (left < 0) return ['expired', 'venció'];
  if (left === 0) return ['expires today', 'vence hoy'];
  if (left === 1) return ['expires tomorrow', 'vence mañana'];
  return [`expires in ${String(left)} days`, `vence en ${String(left)} días`];
};

/** Only the number and the date: the finding stays behind the login of the portal. */
export function textOf({ notices }: Mail, portal: string): { subject: string; body: string } {
  const sorted = [...notices].sort((a, b) => a.daysLeft - b.daysLeft);
  const lines = (language: 0 | 1) =>
    sorted.map(
      (n) =>
        `- ${n.requestId}: ${when(n.daysLeft)[language]} (${n.expires})\n` +
        `  ${portal}/request?id=${encodeURIComponent(n.requestId)}`,
    );
  const [first] = sorted;
  const subject =
    sorted.length === 1 && first !== undefined
      ? `ShiftGuard: ${first.requestId} ${when(first.daysLeft).join(' / ')}`
      : `ShiftGuard: ${String(sorted.length)} exceptions / excepciones`;
  const body = [
    'After its last day, an exception stops applying and its finding can stop the build again.',
    'Fix it, or ask for a renewal in the portal.',
    '',
    ...lines(0),
    '',
    '---',
    '',
    'Pasado su último día, una excepción deja de aplicarse y su hallazgo puede volver a detener el build.',
    'Corrígelo o pide una renovación en el portal.',
    '',
    ...lines(1),
    '',
  ].join('\n');
  return { subject, body };
}
