import { describe, expect, it } from 'vitest';
import {
  evaluateGate,
  filterExcluded,
  resolvePolicy,
  type ShiftGuardConfig,
} from '../src/index.js';
import { makeFinding } from './helpers.js';

const config: ShiftGuardConfig = {
  version: 1,
  tools: ['checkov'],
  failOnSeverity: 'critical',
  exclude: ['demo/**'],
};

describe('resolvePolicy', () => {
  it('uses defaults when nothing is set', () => {
    const result = resolvePolicy({});
    expect(result).toMatchObject({
      ok: true,
      policy: {
        tools: ['trivy', 'checkov', 'gitleaks'],
        failOnSeverity: 'high',
        sources: { tools: 'default', failOnSeverity: 'default' },
      },
    });
  });

  it('lets shiftguard.yml override defaults', () => {
    expect(resolvePolicy({ tools: '', failOnSeverity: '  ' }, config)).toMatchObject({
      ok: true,
      policy: {
        tools: ['checkov'],
        failOnSeverity: 'critical',
        exclude: ['demo/**'],
        sources: { tools: 'config', failOnSeverity: 'config' },
      },
    });
  });

  it('lets explicit task inputs override the file', () => {
    expect(
      resolvePolicy({ tools: 'Trivy,\ncheckov trivy', failOnSeverity: 'NONE' }, config),
    ).toMatchObject({
      ok: true,
      policy: {
        tools: ['trivy', 'checkov'],
        failOnSeverity: 'none',
        sources: { tools: 'input', failOnSeverity: 'input' },
      },
    });
  });

  it('reports invalid inputs instead of guessing', () => {
    const result = resolvePolicy({ tools: 'trivy, nmap', failOnSeverity: 'low' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toMatch(/nmap/);
  });

  it('requires at least one tool', () => {
    expect(resolvePolicy({ tools: ' , ' })).toMatchObject({ ok: false });
  });
});

describe('filterExcluded', () => {
  const findings = [
    makeFinding({ fingerprint: 'a'.repeat(32), file: 'demo/app/x.tf' }),
    makeFinding({ fingerprint: 'b'.repeat(32), file: 'infra/main.tf' }),
    makeFinding({ fingerprint: 'c'.repeat(32), file: '.github/workflows/ci.yml' }),
    makeFinding({ fingerprint: 'd'.repeat(32), file: undefined }),
  ];

  it('drops findings under excluded globs and keeps file-less ones', () => {
    const { kept, excluded } = filterExcluded(findings, ['demo/**', '.github/**']);
    expect(excluded).toBe(2);
    expect(kept.map((f) => f.fingerprint[0])).toEqual(['b', 'd']);
  });

  it('keeps everything without patterns', () => {
    expect(filterExcluded(findings, []).kept).toHaveLength(4);
  });
});

describe('evaluateGate', () => {
  const findings = [
    makeFinding({ fingerprint: '1'.repeat(32), severity: 'critical', tool: 'trivy' }),
    makeFinding({ fingerprint: '2'.repeat(32), severity: 'high' }),
    makeFinding({ fingerprint: '3'.repeat(32), severity: 'medium' }),
    makeFinding({
      fingerprint: '4'.repeat(32),
      severity: 'critical',
      suppression: {
        type: 'risk-acceptance',
        reason: 'accepted',
        approvedBy: ['x'],
        expires: '2027-01-01',
      },
    }),
  ];

  it('fails on non-suppressed findings at or above the threshold', () => {
    const gate = evaluateGate(findings, 'high');
    expect(gate.status).toBe('failed');
    expect(gate.blocking.map((f) => f.severity)).toEqual(['critical', 'high']);
    expect(gate.summary).toMatchObject({
      total: 4,
      active: 3,
      suppressed: 1,
      blocking: 2,
      bySeverity: { critical: 1, high: 1, medium: 1, low: 0, info: 0 },
      byTool: { trivy: 1, checkov: 2 },
    });
  });

  it('ignores suppressed findings', () => {
    expect(evaluateGate(findings.slice(3), 'critical').status).toBe('passed');
  });

  it('passes with issues in report-only mode', () => {
    expect(evaluateGate(findings, 'none')).toMatchObject({
      status: 'passed-with-issues',
      blocking: [],
    });
  });

  it('passes with issues when nothing reaches the threshold', () => {
    expect(evaluateGate(findings.slice(2, 3), 'high').status).toBe('passed-with-issues');
  });

  it('passes clean with no findings', () => {
    expect(evaluateGate([], 'medium').status).toBe('passed');
  });
});
