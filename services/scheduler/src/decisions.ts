// Who has to know that a request changed, some minutes later (docs/security/exception-management.md §8).
import { refusal, type ExceptionRequest } from '@shiftguard/core/requests';
import type { Role } from '@shiftguard/core/roles';
import { Mailbox, type Mail } from './notices.js';

export interface Approver {
  subject: string;
  email: string;
  roles: readonly Role[];
}

/** What changed before is not news: turning this on must not write about old requests. */
const NEWS_MS = 3 * 86_400_000;

const isRecent = (request: ExceptionRequest, now: Date) =>
  now.getTime() - Date.parse(request.updatedAt) <= NEWS_MS;
const isPending = ({ state }: ExceptionRequest) =>
  state === 'pending-security' || state === 'pending-risk';

/** Whether it is necessary to know who the approvers are. */
export const someoneMustDecide = (requests: readonly ExceptionRequest[], now: Date): boolean =>
  requests.some((r) => isPending(r) && isRecent(r, now));

export function decisionMails(
  requests: readonly ExceptionRequest[],
  approvers: readonly Approver[],
  now: Date,
): Mail[] {
  const box = new Mailbox(now);
  for (const request of requests) {
    const { state, version, requester, approvals } = request;
    // Whoever withdraws a request already knows.
    if (!isRecent(request, now) || state === 'withdrawn') continue;
    const people = isPending(request)
      ? // The same rule as the API: neither its requester nor who already approved it.
        approvers.filter((a) => refusal(request, 'approve', a, now) === undefined)
      : state === 'revoked'
        ? [requester, ...approvals]
        : [requester];
    box.add(request, people, `v${String(version)}`, { state });
  }
  return box.mails();
}
