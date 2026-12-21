import { describe, expect, it } from 'vitest';
import { normalizeSarif, SarifValidationError } from '../src/index.js';
import { fixture, sarif } from './helpers.js';

describe('normalizeSarif with real Trivy output', () => {
  const { findings, warnings } = normalizeSarif(fixture('trivy.sarif'));

  it('reads every result with tool metadata', () => {
    expect(findings).toHaveLength(18);
    expect(warnings).toEqual([]);
    expect(findings.every((f) => f.tool === 'trivy' && f.toolVersion === '0.67.2')).toBe(true);
  });

  it('uses Trivy own severity label and keeps the CVSS score', () => {
    const f = findings.find((x) => x.ruleId === 'CVE-2024-45590');
    expect(f).toMatchObject({
      severity: 'high',
      severitySource: 'tool-tag',
      score: 7.5,
      cve: 'CVE-2024-45590',
      file: 'demo/app/package-lock.json',
      package: { name: 'body-parser', installedVersion: '1.18.2', fixedVersion: '1.20.3' },
    });
    expect(f?.helpUri).toMatch(/^https:\/\//);
  });

  it('produces unique 32-char fingerprints', () => {
    const fps = findings.map((f) => f.fingerprint);
    expect(new Set(fps).size).toBe(fps.length);
    expect(fps.every((fp) => /^[a-f0-9]{32}$/.test(fp))).toBe(true);
  });

  it('covers both ecosystems in the demo', () => {
    const files = new Set(findings.map((f) => f.file));
    expect(files).toEqual(new Set(['demo/app/package-lock.json', 'demo/app/requirements.txt']));
  });
});

describe('normalizeSarif with real Checkov output', () => {
  const { findings } = normalizeSarif(fixture('checkov.sarif'));

  it('maps Checkov rules through the built-in severity map', () => {
    expect(findings).toHaveLength(22);
    expect(findings.find((f) => f.ruleId === 'CKV_AWS_24')).toMatchObject({
      severity: 'high',
      severitySource: 'builtin-map',
      file: 'demo/terraform/main.tf',
    });
    expect(findings.find((f) => f.ruleId === 'CKV_DOCKER_2')?.severity).toBe('low');
  });

  it('never treats every Checkov result as high', () => {
    const severities = new Set(findings.map((f) => f.severity));
    expect(severities.size).toBeGreaterThan(2);
  });
});

describe('severity resolution', () => {
  const rule = {
    id: 'R1',
    properties: { tags: ['security', 'MEDIUM'], 'security-severity': '9.8' },
  };
  const log = sarif({
    tool: { driver: { name: 'Trivy', rules: [rule] } },
    results: [{ ruleId: 'R1', ruleIndex: 0, level: 'error', message: { text: 'x' } }],
  });

  it('prefers shiftguard.yml overrides over everything', () => {
    const { findings } = normalizeSarif(log, { severityOverrides: { R1: 'low' } });
    expect(findings[0]).toMatchObject({ severity: 'low', severitySource: 'override' });
  });

  it('prefers the tool label over the numeric score', () => {
    expect(normalizeSarif(log).findings[0]).toMatchObject({
      severity: 'medium',
      severitySource: 'tool-tag',
    });
  });

  it('uses the score when there is no label', () => {
    const scored = sarif({
      tool: {
        driver: { name: 'x', rules: [{ id: 'R', properties: { 'security-severity': 9.1 } }] },
      },
      results: [{ ruleId: 'R', message: { text: 'x' } }],
    });
    expect(normalizeSarif(scored).findings[0]).toMatchObject({
      severity: 'critical',
      severitySource: 'score',
    });
  });

  it('falls back to the unmapped-Checkov default and then to SARIF level', () => {
    const unmapped = sarif({
      tool: { driver: { name: 'Checkov' } },
      results: [{ ruleId: 'CKV_NEW_999', level: 'error', message: { text: 'x' } }],
    });
    expect(normalizeSarif(unmapped).findings[0]).toMatchObject({
      severity: 'medium',
      severitySource: 'builtin-map',
    });

    const generic = sarif({
      tool: {
        driver: { name: 'other', rules: [{ id: 'G', defaultConfiguration: { level: 'warning' } }] },
      },
      results: [{ ruleId: 'G', message: { text: 'x' } }],
    });
    expect(normalizeSarif(generic).findings[0]).toMatchObject({
      severity: 'medium',
      severitySource: 'level',
    });
  });

  it('ignores out-of-range scores', () => {
    const bad = sarif({
      tool: {
        driver: { name: 'x', rules: [{ id: 'R', properties: { 'security-severity': '42' } }] },
      },
      results: [{ ruleId: 'R', level: 'note', message: { text: 'x' } }],
    });
    expect(normalizeSarif(bad).findings[0]).toMatchObject({
      severity: 'low',
      severitySource: 'level',
    });
  });
});

describe('fingerprints', () => {
  const run = (startLine: number, snippet: string): unknown =>
    sarif({
      tool: { driver: { name: 'Checkov' } },
      results: [
        {
          ruleId: 'CKV_AWS_24',
          message: { text: 'SSH open' },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: 'tf/main.tf' },
                region: { startLine, snippet: { text: snippet } },
              },
            },
          ],
        },
      ],
    });

  it('survive line moves when the code is the same', () => {
    const a = normalizeSarif(run(10, 'resource "aws_security_group" "ssh" {\n')).findings[0];
    const b = normalizeSarif(run(42, '\n  resource  "aws_security_group" "ssh" {')).findings[0];
    expect(a?.fingerprint).toBe(b?.fingerprint);
  });

  it('change when the flagged code changes', () => {
    const a = normalizeSarif(run(10, 'resource "aws_security_group" "ssh" {')).findings[0];
    const b = normalizeSarif(run(10, 'resource "aws_security_group" "rdp" {')).findings[0];
    expect(a?.fingerprint).not.toBe(b?.fingerprint);
  });

  it('deduplicate identical results', () => {
    const log = sarif({
      tool: { driver: { name: 'x' } },
      results: [
        { ruleId: 'R', message: { text: 'a' }, partialFingerprints: { h: '1' } },
        { ruleId: 'R', message: { text: 'a' }, partialFingerprints: { h: '1' } },
      ],
    });
    expect(normalizeSarif(log).findings).toHaveLength(1);
  });
});

describe('untrusted input handling', () => {
  it('rejects logs that are not SARIF 2.1.0', () => {
    expect(() => normalizeSarif({ version: '1.0', runs: [] })).toThrow(SarifValidationError);
    expect(() => normalizeSarif('nope')).toThrow(/Invalid SARIF/);
    expect(() => normalizeSarif({ version: '2.1.0', runs: [{ tool: {} }] })).toThrow(
      /runs\.0\.tool\.driver/,
    );
  });

  it('drops unsafe locations and warns', () => {
    const log = sarif({
      tool: { driver: { name: 'x' } },
      results: [
        {
          ruleId: 'R',
          message: { text: 'x' },
          locations: [{ physicalLocation: { artifactLocation: { uri: '../../etc/passwd' } } }],
        },
      ],
    });
    const { findings, warnings } = normalizeSarif(log);
    expect(findings[0]?.file).toBeUndefined();
    expect(warnings[0]).toMatch(/unsafe or non-file location/);
  });

  it('keeps only https help links and truncates huge text', () => {
    const log = sarif({
      // eslint-disable-next-line no-script-url -- malicious input under test
      tool: { driver: { name: 'x', rules: [{ id: 'R', helpUri: 'javascript:alert(1)' }] } },
      results: [{ ruleId: 'R', message: { text: 'A'.repeat(10_000) } }],
    });
    const f = normalizeSarif(log).findings[0];
    expect(f?.helpUri).toBeUndefined();
    expect(f?.message.length).toBe(4000);
  });

  it('handles results without rule, id, message text or location', () => {
    const log = sarif({ tool: { driver: { name: 'x' } }, results: [{ message: {} }] });
    expect(normalizeSarif(log).findings[0]).toMatchObject({
      ruleId: 'unknown-rule',
      title: 'unknown-rule',
    });
  });

  it('parses scoped npm packages from the location message', () => {
    const log = sarif({
      tool: { driver: { name: 'x' } },
      results: [
        {
          ruleId: 'GHSA-abcd-efgh-ijkl',
          message: { text: 'vuln' },
          locations: [{ message: { text: 'package-lock.json: @scope/pkg@1.2.3' } }],
        },
      ],
    });
    expect(normalizeSarif(log).findings[0]).toMatchObject({
      cve: 'GHSA-abcd-efgh-ijkl',
      package: { name: '@scope/pkg', installedVersion: '1.2.3' },
    });
  });
});
