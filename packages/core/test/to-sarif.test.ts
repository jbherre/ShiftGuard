import { describe, expect, it } from 'vitest';
import { normalizeSarif, toSarif } from '../src/index.js';
import { makeFinding } from './helpers.js';

describe('toSarif', () => {
  const findings = [
    makeFinding({
      fingerprint: 'a'.repeat(32),
      severity: 'critical',
      helpUri: 'https://docs/x',
      description: 'desc',
      score: 9.8,
      endLine: 12,
    }),
    makeFinding({
      fingerprint: 'b'.repeat(32),
      ruleId: 'CKV_AWS_21',
      severity: 'low',
      message: '',
      suppression: {
        exceptionId: 'EXC-2026-0001',
        type: 'risk-acceptance',
        reason: 'ok',
        approvedBy: ['a'],
        expires: '2027-01-01',
      },
    }),
    makeFinding({
      fingerprint: 'c'.repeat(32),
      tool: 'trivy',
      ruleId: 'CVE-1',
      severity: 'info',
      file: undefined,
      startLine: undefined,
    }),
    makeFinding({
      fingerprint: 'd'.repeat(32),
      tool: 'trivy',
      ruleId: 'CVE-2',
      severity: 'medium',
      startLine: undefined,
      suppression: {
        type: 'false-positive',
        reason: 'no',
        approvedBy: ['b'],
        expires: '2027-01-01',
      },
    }),
  ];
  const log = toSarif(findings, [{ name: 'checkov', version: '3.2.500' }, { name: 'trivy' }]) as {
    version: string;
    runs: {
      tool: { driver: { name: string; rules: unknown[] } };
      results: Record<string, unknown>[];
    }[];
  };

  it('emits one run per tool with its rules', () => {
    expect(log.version).toBe('2.1.0');
    expect(log.runs.map((r) => r.tool.driver.name)).toEqual(['checkov', 'trivy']);
    expect(log.runs[0]?.tool.driver.rules).toHaveLength(2);
  });

  it('maps severity to level and keeps the stable fingerprint', () => {
    expect(log.runs[0]?.results[0]).toMatchObject({
      level: 'error',
      partialFingerprints: { 'shiftguard/v1': 'a'.repeat(32) },
      properties: { 'shiftguard/severity': 'critical', 'security-severity': '9.8' },
    });
    expect(log.runs[1]?.results[0]).toMatchObject({ level: 'none' });
    expect(log.runs[1]?.results[0]?.['locations']).toBeUndefined();
  });

  it('writes accepted exceptions as native SARIF suppressions', () => {
    expect(log.runs[0]?.results[1]).toMatchObject({
      message: { text: 'S3 bucket is public' },
      suppressions: [
        { kind: 'external', status: 'accepted', justification: 'risk-acceptance: ok' },
      ],
    });
    expect(log.runs[1]?.results[1]).toMatchObject({
      suppressions: [{ properties: { 'shiftguard/exceptionId': null } }],
    });
  });

  it('round-trips through the normalizer', () => {
    const again = normalizeSarif(log).findings;
    expect(again.map((f) => f.severity)).toEqual(['critical', 'low', 'info', 'medium']);
  });
});
