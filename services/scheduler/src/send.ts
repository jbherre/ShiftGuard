import type { ExceptionRequest } from '@shiftguard/core/requests';
import { decisionMails, someoneMustDecide, type Approver } from './decisions.js';
import { cveOf, mailsFor, textOf, type Mail, type Notice } from './notices.js';
import { EPSS_URL, KEV_URL, exploited, likely, type Threat } from './threats.js';

export interface Ports {
  requests(): Promise<ExceptionRequest[]>;
  approvers(): Promise<Approver[]>;
  /** The keys, among these, of the notices already sent. */
  sent(keys: readonly string[]): Promise<ReadonlySet<string>>;
  remember(notices: readonly Notice[]): Promise<void>;
  download(url: string): Promise<Uint8Array>;
  send(to: string, subject: string, body: string): Promise<void>;
  log(level: 'info' | 'error', message: string, fields: Record<string, unknown>): void;
}

/** A list that cannot be read must not hold back the other one, nor the dates. */
async function threatsOf(ports: Ports, requests: readonly ExceptionRequest[], now: Date) {
  const threats = new Map<string, Threat>();
  const cves = new Set(requests.flatMap((r) => cveOf(r, now) ?? []));
  let failed = 0;
  if (cves.size === 0) return { threats, failed };
  const sources = [
    ['epss', EPSS_URL, likely],
    // The last one wins: what already happens matters more than what may happen.
    [
      'kev',
      KEV_URL,
      (file: Uint8Array, ids: typeof cves) => exploited(Buffer.from(file).toString('utf8'), ids),
    ],
  ] as const;
  for (const [threat, url, read] of sources) {
    try {
      for (const cve of read(await ports.download(url), cves)) threats.set(cve, threat);
    } catch (error) {
      failed += 1;
      ports.log('error', 'threat list not read', {
        list: threat,
        error: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
      });
    }
  }
  return { threats, failed };
}

/** Safe to repeat: it only sends what is missing. Returns how many emails failed. */
async function deliver(ports: Ports, portal: string, mails: readonly Mail[]): Promise<number> {
  let emails = 0;
  let failed = 0;
  for (const mail of mails) {
    const ids = mail.notices.map((n) => n.requestId);
    try {
      const sent = await ports.sent(mail.notices.map((n) => n.key));
      const notices = mail.notices.filter((n) => !sent.has(n.key));
      if (notices.length === 0) continue;
      const { subject, body } = textOf({ ...mail, notices }, portal);
      await ports.send(mail.to, subject, body);
      // After sending: a repeated email is better than one that never arrives.
      await ports.remember(notices);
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
  return failed;
}

/** Every few minutes: requests that wait for somebody, and their answers. */
export async function sendDecisions(ports: Ports, portal: string, now: Date): Promise<void> {
  const requests = await ports.requests();
  const approvers = someoneMustDecide(requests, now) ? await ports.approvers() : [];
  const failed = await deliver(ports, portal, decisionMails(requests, approvers, now));
  if (failed > 0) throw new Error(`${String(failed)} emails were not sent`);
}

/** Once a day: dates and threats. Fails at the end if anything was left out. */
export async function sendNotices(ports: Ports, portal: string, now: Date): Promise<void> {
  const requests = await ports.requests();
  const lists = await threatsOf(ports, requests, now);
  const failed = await deliver(ports, portal, mailsFor(requests, now, lists.threats));
  if (failed + lists.failed > 0) {
    throw new Error(
      `${String(failed)} emails were not sent and ${String(lists.failed)} lists were not read`,
    );
  }
}
