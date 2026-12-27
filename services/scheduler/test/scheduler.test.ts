import { describe, expect, it } from 'vitest';
import { decide, submit, type Actor, type ExceptionRequest } from '@shiftguard/core/requests';
import { mailsFor, textOf } from '../src/notices.js';
import { sendNotices, type Ports } from '../src/send.js';

const PORTAL = 'https://portal.example.test';
const person = (name: string, role: Actor['roles'][number]): Actor => ({
  subject: `subject-of-${name}`,
  email: `${name}@example.test`,
  roles: [role],
});
const DEV = person('dev', 'Developer');
const SEC = person('sec', 'SecurityApprover');
const at = (day: string) => new Date(`${day}T13:00:00Z`);

function approved(
  id: string,
  {
    expires = '2027-01-31',
    on = '2026-12-01',
    previous = undefined as ExceptionRequest | undefined,
  } = {},
): ExceptionRequest {
  const target = {
    ...{ repository: 'acme/Shop/web', pipeline: 'acme/Shop/7', fingerprint: 'a'.repeat(32) },
    ...{ tool: 'trivy', ruleId: 'CVE-1', title: 'A secret title', severity: 'low' as const },
  };
  const draft = {
    type: 'false-positive' as const,
    reason: 'It is never called.',
    evidence: 'The function is not in the bundle.',
    expires,
  };
  const input = { id, draft, target, ...(previous === undefined ? {} : { previous }) };
  const { request } = submit(input, DEV, at(on));
  return decide(request, 'approve', SEC, {
    comment: 'Checked in the code.',
    current: target,
    now: at(on),
  }).request;
}

const daysLeft = (requests: ExceptionRequest[], day: string) =>
  mailsFor(requests, at(day)).map((m) => [m.to, ...m.notices.map((n) => n.daysLeft)]);

describe('mailsFor', () => {
  const one = [approved('EXC-2026-0001')];

  it.each([
    ['2027-01-16', []],
    ['2027-01-17', [['dev@example.test', 14]]],
    ['2027-01-24', [['dev@example.test', 7]]],
    ['2027-01-30', [['dev@example.test', 1]]],
    ['2027-01-31', [['dev@example.test', 0]]],
    [
      '2027-02-01',
      [
        ['dev@example.test', -1],
        ['sec@example.test', -1],
      ],
    ],
  ])('on %s', (day, expected) => {
    expect(daysLeft(one, day)).toEqual(expected);
  });

  it('makes up for a run that failed, but not for old ones', () => {
    expect(daysLeft(one, '2027-01-20')).toEqual([['dev@example.test', 11]]);
    expect(daysLeft(one, '2027-01-21')).toEqual([]);
    expect(daysLeft(one, '2027-02-04')).toHaveLength(2);
    expect(daysLeft(one, '2027-02-05')).toEqual([]);
  });

  it('does not repeat the date to who has just asked for it', () => {
    const short = [approved('EXC-2026-0002', { on: '2027-01-19' })];
    expect(daysLeft(short, '2027-01-20')).toEqual([]);
    expect(daysLeft(short, '2027-01-24')).toEqual([['dev@example.test', 7]]);
  });

  it('is silent about what was renewed or revoked', () => {
    const [old] = one as [ExceptionRequest];
    const renewal = approved('EXC-2027-0001', {
      ...{ expires: '2027-06-01', on: '2027-01-20', previous: old },
    });
    expect(renewal.renews).toBe(old.id);
    expect(daysLeft([old, renewal], '2027-01-24')).toEqual([]);
    expect(daysLeft([old, { ...renewal, state: 'pending-security' }], '2027-01-24')).toHaveLength(
      1,
    );
    expect(daysLeft([{ ...old, state: 'revoked' }], '2027-01-24')).toEqual([]);
  });
});

describe('textOf', () => {
  const [mail] = mailsFor(
    [approved('EXC-2026-0001'), approved('EXC-2026-0002', { expires: '2027-01-25' })],
    at('2027-01-24'),
  );
  it('has the number, the date and a link, and nothing about the finding', () => {
    if (mail === undefined) throw new Error('No mail');
    const { subject, body } = textOf(mail, PORTAL);
    expect(subject).toBe('ShiftGuard: 2 exceptions / excepciones');
    expect(body).toContain('EXC-2026-0002: expires tomorrow (2027-01-25)');
    expect(body).toContain('EXC-2026-0001: vence en 7 días (2027-01-31)');
    expect(body).toContain(`${PORTAL}/request?id=EXC-2026-0001`);
    expect(body).not.toMatch(/CVE-1|secret title|acme/);
  });
  it.each([
    [-1, 'expired / venció'],
    [0, 'expires today / vence hoy'],
  ])('says it in the subject when there is one (%i)', (left, text) => {
    const notice = { key: 'k', requestId: 'EXC-2026-0001', expires: '2027-01-31', daysLeft: left };
    expect(textOf({ to: 'a', notices: [notice] }, PORTAL).subject).toBe(
      `ShiftGuard: EXC-2026-0001 ${text}`,
    );
  });
});

describe('sendNotices', () => {
  function world(requests: ExceptionRequest[]) {
    const kept = new Set<string>();
    const mails: string[] = [];
    const logs: unknown[] = [];
    const broken = new Set<string>();
    const ports: Ports = {
      requests: () => Promise.resolve(requests),
      sent: (keys) => Promise.resolve(new Set(keys.filter((k) => kept.has(k)))),
      remember: (keys) => {
        for (const key of keys) kept.add(key);
        return Promise.resolve();
      },
      send: (to) => {
        if (broken.has(to)) return Promise.reject(new Error(`${to} is not verified`));
        mails.push(to);
        return Promise.resolve();
      },
      log: (level, message, fields) => logs.push({ level, message, ...fields }),
    };
    return { ports, mails, logs, broken };
  }

  it('sends each notice once', async () => {
    const { ports, mails } = world([approved('EXC-2026-0001')]);
    await sendNotices(ports, PORTAL, at('2027-01-24'));
    await sendNotices(ports, PORTAL, at('2027-01-25'));
    expect(mails).toEqual(['dev@example.test']);
    await sendNotices(ports, PORTAL, at('2027-01-30'));
    expect(mails).toHaveLength(2);
  });

  it('one address that fails does not stop the others, and only it is tried again', async () => {
    const { ports, mails, logs, broken } = world([approved('EXC-2026-0001')]);
    broken.add('dev@example.test');
    await expect(sendNotices(ports, PORTAL, at('2027-02-01'))).rejects.toThrow('1 emails');
    expect(mails).toEqual(['sec@example.test']);
    expect(JSON.stringify(logs)).not.toContain('@');
    broken.clear();
    await sendNotices(ports, PORTAL, at('2027-02-01'));
    expect(mails).toEqual(['sec@example.test', 'dev@example.test']);
  });
});
