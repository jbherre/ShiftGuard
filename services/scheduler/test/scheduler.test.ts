import { describe, expect, it } from 'vitest';
import { decide, submit, type Actor, type ExceptionRequest } from '@shiftguard/core/requests';
import { gzipSync } from 'node:zlib';
import { EPSS_URL, exploited, likely } from '../src/threats.js';
import { mailsFor, textOf } from '../src/notices.js';
import { decisionMails, type Approver } from '../src/decisions.js';
import { sendDecisions, sendNotices, type Ports } from '../src/send.js';

const PORTAL = 'https://portal.example.test';
const person = (name: string, role: Actor['roles'][number]): Actor => ({
  subject: `subject-of-${name}`,
  email: `${name}@example.test`,
  roles: [role],
});
const DEV = person('dev', 'Developer');
const SEC = person('sec', 'SecurityApprover');
const RISK = person('risk', 'RiskOwner');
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
    ...{
      tool: 'trivy',
      ruleId: 'CVE-2021-1111',
      title: 'A secret title',
      severity: 'low' as const,
    },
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

const kev = (...ids: string[]) =>
  Buffer.from(JSON.stringify({ vulnerabilities: ids.map((cveID) => ({ cveID })) }));
const epss = (...rows: string[]) =>
  gzipSync(['#model_version:v1,score_date:2027-01-01', 'cve,epss,percentile', ...rows].join('\n'));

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
    expect(body).not.toMatch(/CVE-|secret title|acme/);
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

describe('decisionMails', () => {
  const NOW = at('2026-12-02');
  const BOTH: Approver = {
    ...person('both', 'Developer'),
    roles: ['SecurityApprover', 'RiskOwner'],
  };
  const people = [SEC, RISK, BOTH];
  const told = (request: ExceptionRequest, now = NOW) =>
    decisionMails([request], people, now).map((m) => m.to.split('@')[0]);
  const done = approved('EXC-2026-0001');
  const pending: ExceptionRequest = {
    ...done,
    version: 1,
    state: 'pending-security',
    approvals: [],
  };

  it.each([
    ['pending-security', pending, ['sec', 'both']],
    ['its own approver', { ...pending, requester: BOTH }, ['sec']],
    ['pending-risk', { ...done, state: 'pending-risk' }, ['risk', 'both']],
    [
      'approved by who is both',
      { ...pending, state: 'pending-risk', approvals: [{ ...BOTH, stage: 'security', at: '' }] },
      ['risk'],
    ],
    ['approved', done, ['dev']],
    ['rejected', { ...pending, state: 'rejected' }, ['dev']],
    ['changes-requested', { ...pending, state: 'changes-requested' }, ['dev']],
    ['revoked', { ...done, state: 'revoked' }, ['dev', 'sec']],
    ['withdrawn', { ...pending, state: 'withdrawn' }, []],
  ] as [string, ExceptionRequest, string[]][])('%s', (_, request, expected) => {
    expect(told(request)).toEqual(expected);
  });

  it('is silent about old changes', () => {
    expect(told(done, at('2026-12-04'))).toEqual(['dev']);
    expect(told(done, at('2026-12-05'))).toEqual([]);
  });

  it('says what happened and nothing about the finding', () => {
    const [mail] = decisionMails([done], people, NOW);
    if (mail === undefined) throw new Error('No mail');
    const { subject, body } = textOf(mail, PORTAL);
    expect(subject).toBe('ShiftGuard: EXC-2026-0001 was approved / fue aprobada');
    expect(body).toContain('EXC-2026-0001: was approved (until 2027-01-31)');
    expect(body).not.toMatch(/CVE-|secret title|acme|never called/);
    const [gone] = decisionMails([{ ...done, state: 'revoked' }], people, NOW);
    if (gone === undefined) throw new Error('No mail');
    expect(textOf(gone, PORTAL).body).toContain('fue revocada\n');
  });
});

describe('threat lists', () => {
  const ours = new Set(['CVE-2021-1111', 'CVE-2021-2222']);
  it('reads them', () => {
    expect(exploited(kev('CVE-2020-0001', 'CVE-2021-2222').toString(), ours)).toEqual([
      'CVE-2021-2222',
    ]);
    expect(
      likely(epss('CVE-2020-0001,0.9,1', 'CVE-2021-1111,0.1,0.9', 'CVE-2021-2222,0.09,0.8'), ours),
    ).toEqual(['CVE-2021-1111']);
  });
  it('an empty list or another format is a failure, not good news', () => {
    expect(() => exploited(kev().toString(), ours)).toThrow();
    expect(() => likely(epss(), ours)).toThrow('Unknown EPSS format');
    expect(() => likely(gzipSync('<html>'), ours)).toThrow('Unknown EPSS format');
  });
  it('the email puts them first, without the name of the vulnerability', () => {
    const [mail] = mailsFor(
      [approved('EXC-2026-0001')],
      at('2027-01-24'),
      new Map([['CVE-2021-1111', 'kev']]),
    );
    if (mail === undefined) throw new Error('No mail');
    const { subject, body } = textOf(mail, PORTAL);
    expect(subject).toBe('ShiftGuard: 1 exception / excepción');
    expect(body).toContain(
      'EXC-2026-0001: its vulnerability is being exploited (applies until 2027-01-31)',
    );
    expect(body.indexOf('exploited')).toBeLessThan(body.indexOf('expires in 7 days'));
    expect(body).not.toContain('CVE-');
  });
});

describe('sendNotices', () => {
  function world(requests: ExceptionRequest[]) {
    const kept = new Set<string>();
    const mails: string[] = [];
    const logs: unknown[] = [];
    const broken = new Set<string>();
    const lists = { kev: kev('CVE-2020-0001'), epss: epss('CVE-2020-0001,0.9,1'), down: false };
    const ports: Ports = {
      requests: () => Promise.resolve(requests),
      approvers: () => Promise.resolve([DEV, SEC, RISK]),
      sent: (keys) => Promise.resolve(new Set(keys.filter((k) => kept.has(k)))),
      download: (url) =>
        lists.down
          ? Promise.reject(new Error('HTTP 503'))
          : Promise.resolve(url === EPSS_URL ? lists.epss : lists.kev),
      remember: (notices) => {
        for (const { key } of notices) kept.add(key);
        return Promise.resolve();
      },
      send: (to) => {
        if (broken.has(to)) return Promise.reject(new Error(`${to} is not verified`));
        mails.push(to);
        return Promise.resolve();
      },
      log: (level, message, fields) => logs.push({ level, message, ...fields }),
    };
    return { ports, mails, logs, broken, lists };
  }

  it('tells each version of a request once, and does not ask for approvers in vain', async () => {
    const done = approved('EXC-2026-0001');
    const requests: ExceptionRequest[] = [
      { ...done, version: 1, state: 'pending-security', approvals: [] },
    ];
    const { ports, mails, broken } = world(requests);
    broken.add('sec@example.test');
    await expect(sendDecisions(ports, PORTAL, at('2026-12-01'))).rejects.toThrow('1 emails');
    broken.clear();
    await sendDecisions(ports, PORTAL, at('2026-12-01'));
    await sendDecisions(ports, PORTAL, at('2026-12-01'));
    expect(mails).toEqual(['sec@example.test']);
    requests[0] = done;
    ports.approvers = () => Promise.reject(new Error('Not needed'));
    await sendDecisions(ports, PORTAL, at('2026-12-01'));
    expect(mails).toEqual(['sec@example.test', 'dev@example.test']);
  });

  it('sends each notice once', async () => {
    const { ports, mails } = world([approved('EXC-2026-0001')]);
    await sendNotices(ports, PORTAL, at('2027-01-24'));
    await sendNotices(ports, PORTAL, at('2027-01-25'));
    expect(mails).toEqual(['dev@example.test']);
    await sendNotices(ports, PORTAL, at('2027-01-30'));
    expect(mails).toHaveLength(2);
  });

  it('tells once, to whoever asked and whoever approved, that a vulnerability got worse', async () => {
    const { ports, mails, lists } = world([approved('EXC-2026-0001')]);
    await sendNotices(ports, PORTAL, at('2026-12-10'));
    expect(mails).toEqual([]);
    lists.epss = epss('CVE-2021-1111,0.2,0.9');
    await sendNotices(ports, PORTAL, at('2026-12-11'));
    expect(mails).toEqual(['dev@example.test', 'sec@example.test']);
    await sendNotices(ports, PORTAL, at('2026-12-12'));
    expect(mails).toHaveLength(2);
    lists.kev = kev('CVE-2021-1111');
    await sendNotices(ports, PORTAL, at('2026-12-13'));
    await sendNotices(ports, PORTAL, at('2026-12-14'));
    expect(mails).toHaveLength(4);
  });

  it('says nothing about threats once it expired', async () => {
    const { ports, mails, lists } = world([approved('EXC-2026-0001')]);
    lists.kev = kev('CVE-2021-1111');
    await sendNotices(ports, PORTAL, at('2027-02-10'));
    expect(mails).toEqual([]);
  });

  it('still warns about the dates when the lists cannot be read, and fails', async () => {
    const { ports, mails, lists } = world([approved('EXC-2026-0001')]);
    lists.down = true;
    await expect(sendNotices(ports, PORTAL, at('2027-01-24'))).rejects.toThrow('2 lists');
    expect(mails).toEqual(['dev@example.test']);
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
