import { describe, expect, it } from 'vitest';
import { applyExceptions, type ExceptionEntry } from '../src/index.js';
import { makeFinding } from './helpers.js';

const NOW = new Date('2026-12-21T15:00:00Z');

function exception(overrides: Partial<ExceptionEntry> = {}): ExceptionEntry {
  return {
    type: 'remediation-pending',
    scope: { rule: 'CKV_AWS_20', path: 'terraform/s3.tf' },
    reason: 'Fix scheduled for next sprint',
    approvedBy: ['ana.security'],
    expires: '2027-01-10',
    ...overrides,
  };
}

describe('applyExceptions', () => {
  it('suppresses a matching finding and records who approved it', () => {
    const { findings, evaluations } = applyExceptions(
      [makeFinding()],
      [exception({ id: 'EXC-2026-0042', ticket: 'https://example.com/1' })],
      NOW,
    );
    expect(findings[0]?.suppression).toEqual({
      exceptionId: 'EXC-2026-0042',
      type: 'remediation-pending',
      reason: 'Fix scheduled for next sprint',
      approvedBy: ['ana.security'],
      expires: '2027-01-10',
      ticket: 'https://example.com/1',
    });
    expect(evaluations[0]).toMatchObject({
      id: 'EXC-2026-0042',
      status: 'active',
      daysLeft: 20,
      problems: [],
    });
  });

  it('does not mutate the input findings', () => {
    const input = [makeFinding()];
    applyExceptions(input, [exception()], NOW);
    expect(input[0]?.suppression).toBeUndefined();
  });

  it('marks exceptions close to expiry', () => {
    const { evaluations } = applyExceptions(
      [makeFinding()],
      [exception({ expires: '2026-12-30' })],
      NOW,
    );
    expect(evaluations[0]).toMatchObject({ status: 'expiring-soon', daysLeft: 9 });
  });

  it('is still valid on its expiry day and blocks again the day after', () => {
    const today = applyExceptions([makeFinding()], [exception({ expires: '2026-12-21' })], NOW);
    expect(today.findings[0]?.suppression).toBeDefined();

    const expired = applyExceptions([makeFinding()], [exception({ expires: '2026-12-20' })], NOW);
    expect(expired.findings[0]?.suppression).toBeUndefined();
    expect(expired.evaluations[0]).toMatchObject({ status: 'expired', daysLeft: -1 });
    expect(expired.evaluations[0]?.problems[0]).toMatch(/blocking again/);
  });

  it('reports expired exceptions that no longer match anything without noise', () => {
    const { evaluations } = applyExceptions([], [exception({ expires: '2026-01-01' })], NOW);
    expect(evaluations[0]).toMatchObject({ status: 'expired', problems: [] });
  });

  it('rejects exceptions longer than allowed for the finding severity', () => {
    const critical = makeFinding({ severity: 'critical' });
    const { findings, evaluations } = applyExceptions(
      [critical],
      [exception({ expires: '2027-01-10' })],
      NOW,
    );
    expect(findings[0]?.suppression).toBeUndefined();
    expect(evaluations[0]?.status).toBe('rejected');
    expect(evaluations[0]?.problems[0]).toMatch(/at most 14 days/);
  });

  it('allows longer windows for risk acceptance and false positives', () => {
    const high = makeFinding({ severity: 'high' });
    const risk = applyExceptions(
      [high],
      [exception({ type: 'risk-acceptance', expires: '2027-03-01' })],
      NOW,
    );
    expect(risk.evaluations[0]?.status).toBe('active');
    const fp = applyExceptions(
      [high],
      [exception({ type: 'false-positive', expires: '2027-12-01' })],
      NOW,
    );
    expect(fp.evaluations[0]?.status).toBe('active');
  });

  it('only accepts false-positive exceptions for secrets', () => {
    const secret = makeFinding({ tool: 'gitleaks', ruleId: 'aws-access-token', severity: 'low' });
    const scope = { rule: 'aws-access-token', path: 'terraform/s3.tf' };
    const risk = applyExceptions([secret], [exception({ type: 'risk-acceptance', scope })], NOW);
    expect(risk.evaluations[0]?.problems[0]).toMatch(/rotate real secrets/);
    const fp = applyExceptions([secret], [exception({ type: 'false-positive', scope })], NOW);
    expect(fp.evaluations[0]?.status).toBe('active');
  });

  it('matches by fingerprint, by package and by package@version', () => {
    const vuln = makeFinding({
      fingerprint: 'f'.repeat(32),
      tool: 'trivy',
      ruleId: 'CVE-2024-1',
      severity: 'low',
      package: { name: 'lodash', installedVersion: '4.17.15' },
    });
    const byFp = applyExceptions(
      [vuln],
      [exception({ scope: { fingerprint: 'f'.repeat(32) } })],
      NOW,
    );
    expect(byFp.evaluations[0]?.status).toBe('active');
    const byPkg = applyExceptions(
      [vuln],
      [exception({ scope: { rule: 'CVE-2024-1', package: 'lodash' } })],
      NOW,
    );
    expect(byPkg.evaluations[0]?.status).toBe('active');
    const byPkgVer = applyExceptions(
      [vuln],
      [exception({ scope: { rule: 'CVE-2024-1', package: 'lodash@4.17.15' } })],
      NOW,
    );
    expect(byPkgVer.evaluations[0]?.status).toBe('active');
    const otherVer = applyExceptions(
      [vuln],
      [exception({ scope: { rule: 'CVE-2024-1', package: 'lodash@4.17.21' } })],
      NOW,
    );
    expect(otherVer.evaluations[0]?.status).toBe('unused');
  });

  it('never matches a package scope against findings without package data', () => {
    const { evaluations } = applyExceptions(
      [makeFinding()],
      [exception({ scope: { rule: 'CKV_AWS_20', package: 'x' } })],
      NOW,
    );
    expect(evaluations[0]?.status).toBe('unused');
  });

  it('accepts ./-prefixed paths and requires the same rule', () => {
    const ok = applyExceptions(
      [makeFinding()],
      [exception({ scope: { rule: 'CKV_AWS_20', path: './terraform/s3.tf' } })],
      NOW,
    );
    expect(ok.evaluations[0]?.status).toBe('active');
    const otherRule = applyExceptions(
      [makeFinding()],
      [exception({ scope: { rule: 'CKV_AWS_21', path: 'terraform/s3.tf' } })],
      NOW,
    );
    expect(otherRule.evaluations[0]?.status).toBe('unused');
  });

  it('lets the first matching exception win', () => {
    const { evaluations } = applyExceptions(
      [makeFinding()],
      [exception({ id: 'EXC-2026-0001' }), exception({ id: 'EXC-2026-0002' })],
      NOW,
    );
    expect(evaluations.map((e) => e.status)).toEqual(['active', 'unused']);
  });
});
