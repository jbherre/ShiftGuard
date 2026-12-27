// Which exceptions deserve an email today, and to whom (docs/security/exception-management.md §8).
import type { Threat } from './threats.js';
import { daysUntil, type ExceptionRequest, type RequestState } from '@shiftguard/core/requests';

/** Days left at which people are warned. -1: it expired, and the finding blocks again. */
export const MILESTONES = [14, 7, 1, -1] as const;
/** A run that failed is made up for during these days; later, the warning is no longer news. */
const LATE_DAYS = 3;
const DAY = 86_400_000;

export interface Notice {
  /** One per exception, reason and person: it is what is remembered as sent. */
  key: string;
  requestId: string;
  expires: string;
  daysLeft: number;
  /** It is not about the date: the vulnerability became more dangerous. */
  threat?: Threat;
  /** Nor this one: somebody asked, or somebody decided. */
  state?: RequestState;
}

export interface Mail {
  to: string;
  notices: Notice[];
}

/** Puts together what each person has to know. */
export class Mailbox {
  private readonly bySubject = new Map<string, Mail>();
  constructor(private readonly now: Date) {}

  add(
    { id, draft }: ExceptionRequest,
    people: readonly { subject: string; email: string }[],
    what: string,
    why: Pick<Notice, 'threat' | 'state'> = {},
  ): void {
    for (const { subject, email } of new Map(people.map((p) => [p.subject, p])).values()) {
      const mail = this.bySubject.get(subject) ?? { to: email, notices: [] };
      mail.notices.push({
        key: `${id}#${what}#${subject}`,
        requestId: id,
        expires: draft.expires,
        daysLeft: daysUntil(draft.expires, this.now),
        ...why,
      });
      this.bySubject.set(subject, mail);
    }
  }

  mails(): Mail[] {
    return [...this.bySubject.values()];
  }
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

/** The vulnerability that an exception which still applies covers, if it is one. */
export function cveOf(request: ExceptionRequest, now: Date): string | undefined {
  if (request.state !== 'approved' || daysUntil(request.draft.expires, now) < 0) return undefined;
  return /^CVE-\d{4}-\d{4,}$/.test(request.target.ruleId) ? request.target.ruleId : undefined;
}

/** One email per person, with all their exceptions. */
export function mailsFor(
  requests: readonly ExceptionRequest[],
  now: Date,
  threats: ReadonlyMap<string, Threat> = new Map(),
): Mail[] {
  const renewed = new Set(requests.filter((r) => r.state === 'approved').map((r) => r.renews));
  const box = new Mailbox(now);
  for (const request of requests) {
    if (request.state !== 'approved' || renewed.has(request.id)) continue;
    const { requester, approvals } = request;
    const threat = threats.get(cveOf(request, now) ?? '');
    // Who approved it is who can revoke it.
    if (threat !== undefined) box.add(request, [requester, ...approvals], threat, { threat });
    const milestone = milestoneOf(request, now);
    if (milestone === undefined) continue;
    // Who accepted the risk learns that it ended.
    const people = milestone < 0 ? [requester, ...approvals] : [requester];
    box.add(request, people, String(milestone));
  }
  return box.mails();
}

const dateText = (left: number): [string, string] => {
  if (left < 0) return ['expired', 'venció'];
  if (left === 0) return ['expires today', 'vence hoy'];
  if (left === 1) return ['expires tomorrow', 'vence mañana'];
  return [`expires in ${String(left)} days`, `vence en ${String(left)} días`];
};
const THREAT_TEXT: Record<Threat, [string, string]> = {
  kev: ['its vulnerability is being exploited', 'su vulnerabilidad se está explotando'],
  epss: [
    'its vulnerability is likely to be exploited',
    'es probable que exploten su vulnerabilidad',
  ],
};
const dateNote = ({ threat, state, expires }: Notice): [string, string] => {
  // The date means nothing for what will not apply.
  if (state === 'rejected' || state === 'revoked') return ['', ''];
  if (state !== undefined) return [` (until ${expires})`, ` (hasta ${expires})`];
  if (threat !== undefined) return [` (applies until ${expires})`, ` (vigente hasta ${expires})`];
  return [` (${expires})`, ` (${expires})`];
};
const YOUR_TURN: [string, string] = ['waits for your decision', 'espera tu decisión'];
const STATE_TEXT: Record<RequestState, [string, string]> = {
  'pending-security': YOUR_TURN,
  'pending-risk': YOUR_TURN,
  'changes-requested': ['needs changes', 'necesita cambios'],
  approved: ['was approved', 'fue aprobada'],
  rejected: ['was rejected', 'fue rechazada'],
  withdrawn: ['was withdrawn', 'fue retirada'],
  revoked: ['was revoked', 'fue revocada'],
};
const says = ({ threat, state, daysLeft }: Notice) => {
  if (state !== undefined) return STATE_TEXT[state];
  return threat === undefined ? dateText(daysLeft) : THREAT_TEXT[threat];
};

const ADVICE = {
  state: [
    'Exception requests that changed. The reasons and the finding are in the portal.',
    'Solicitudes de excepción que cambiaron. Los motivos y el hallazgo están en el portal.',
  ],
  threat: [
    'According to CISA KEV or EPSS, attackers use an accepted vulnerability or will probably use it. The exception still applies: review it, and revoke it in the portal if it is no longer acceptable.',
    'Según CISA KEV o EPSS, hay atacantes que usan una vulnerabilidad aceptada o es probable que la usen. La excepción sigue vigente: revísala y revócala en el portal si ya no es aceptable.',
  ],
  date: [
    'After its last day, an exception stops applying and its finding can stop the build again. Fix it, or ask for a renewal in the portal.',
    'Pasado su último día, una excepción deja de aplicarse y su hallazgo puede volver a detener el build. Corrígelo o pide una renovación en el portal.',
  ],
} as const;

/** Only the number, the date and why: the finding stays behind the login of the portal. */
export function textOf({ notices }: Mail, portal: string): { subject: string; body: string } {
  const byDate = [...notices].sort((a, b) => a.daysLeft - b.daysLeft);
  const groups = [
    { advice: ADVICE.state, notices: byDate.filter((n) => n.state !== undefined) },
    { advice: ADVICE.threat, notices: byDate.filter((n) => n.threat !== undefined) },
    {
      advice: ADVICE.date,
      notices: byDate.filter((n) => n.threat === undefined && n.state === undefined),
    },
  ].filter((g) => g.notices.length > 0);
  const text = (language: 0 | 1) =>
    groups
      .map(({ advice, notices: some }) =>
        [
          advice[language],
          '',
          ...some.map(
            (n) =>
              `- ${n.requestId}: ${says(n)[language]}${dateNote(n)[language]}\n` +
              `  ${portal}/request?id=${encodeURIComponent(n.requestId)}`,
          ),
        ].join('\n'),
      )
      .join('\n\n');
  const [first] = notices;
  const ids = new Set(notices.map((n) => n.requestId)).size;
  const subject =
    notices.length === 1 && first !== undefined
      ? `ShiftGuard: ${first.requestId} ${says(first).join(' / ')}`
      : `ShiftGuard: ${String(ids)} ${ids === 1 ? 'exception / excepción' : 'exceptions / excepciones'}`;
  return { subject, body: `${text(0)}\n\n---\n\n${text(1)}\n` };
}
