import type { ExceptionRequest } from '@shiftguard/core/requests';
import { mailsFor, textOf } from './notices.js';

export interface Ports {
  requests(): Promise<ExceptionRequest[]>;
  /** The keys, among these, of the notices already sent. */
  sent(keys: readonly string[]): Promise<ReadonlySet<string>>;
  remember(keys: readonly string[]): Promise<void>;
  send(to: string, subject: string, body: string): Promise<void>;
  log(level: 'info' | 'error', message: string, fields: Record<string, unknown>): void;
}

/** Safe to repeat: it only sends what is missing. Fails at the end if anybody was left out. */
export async function sendNotices(ports: Ports, portal: string, now: Date): Promise<void> {
  let emails = 0;
  let failed = 0;
  for (const mail of mailsFor(await ports.requests(), now)) {
    const ids = mail.notices.map((n) => n.requestId);
    try {
      const sent = await ports.sent(mail.notices.map((n) => n.key));
      const notices = mail.notices.filter((n) => !sent.has(n.key));
      if (notices.length === 0) continue;
      const { subject, body } = textOf({ ...mail, notices }, portal);
      await ports.send(mail.to, subject, body);
      // After sending: a repeated email is better than one that never arrives.
      await ports.remember(notices.map((n) => n.key));
      emails += 1;
    } catch (error) {
      failed += 1;
      // Without the message: the ones of SES carry the address.
      ports.log('error', 'notice not sent', {
        requests: ids,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
  ports.log('info', 'notices sent', { emails, failed });
  if (failed > 0) throw new Error(`${String(failed)} emails were not sent`);
}
