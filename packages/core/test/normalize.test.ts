import { describe, expect, it } from 'vitest';
import { normalizeSarif, SarifValidationError, type Finding } from '../src/index.js';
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

  it('takes away the folder through which the scanner saw the repository', () => {
    const at = (uri: string) => ({
      version: '2.1.0',
      runs: [
        {
          tool: { driver: { name: 'checkov' } },
          results: [
            {
              ruleId: 'R1',
              message: { text: 'm' },
              locations: [{ physicalLocation: { artifactLocation: { uri } } }],
            },
          ],
        },
      ],
    });
    // The same finding as when it ran in the repository, so that its exceptions still apply.
    expect(normalizeSarif(at('link/a/main.tf'), { root: 'link' }).findings).toEqual(
      normalizeSarif(at('a/main.tf')).findings,
    );
    expect(normalizeSarif(at('linked/main.tf'), { root: 'link' }).findings[0]?.file).toBe(
      'linked/main.tf',
    );
  });

  it('lets shiftguard.yml make a finding more severe, and never less', () => {
    const { findings } = normalizeSarif(log, { severityOverrides: { R1: 'critical' } });
    expect(findings[0]).toMatchObject({ severity: 'critical', severitySource: 'override' });
    const lower = normalizeSarif(log, { severityOverrides: { R1: 'low' } }).findings;
    expect(lower).toEqual(normalizeSarif(log).findings);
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

describe('normalizeSarif with real Gitleaks output (redacted)', () => {
  const { findings } = normalizeSarif(fixture('gitleaks.sarif'));

  it('reads the leak without the secret and rates it high', () => {
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      tool: 'gitleaks',
      ruleId: 'generic-api-key',
      file: 'app/settings.py',
      startLine: 2,
      severity: 'high',
      severitySource: 'builtin-map',
    });
    expect(JSON.stringify(findings)).not.toMatch(/sg_live_|9f8b7c6d/);
  });

  const leak = (ruleId: string, startLine: number, partial: Record<string, string>): unknown =>
    sarif({
      tool: { driver: { name: 'gitleaks' } },
      results: [
        {
          ruleId,
          message: { text: `${ruleId} has detected secret` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: 'app/config.py' },
                region: { startLine, snippet: { text: 'REDACTED' } },
              },
            },
          ],
          partialFingerprints: partial,
        },
      ],
    });
  const empty = { commitSha: '', email: '', author: '', date: '', commitMessage: '' };

  it('rates cloud, source-control and signing credentials as critical', () => {
    for (const rule of [
      'aws-access-token',
      'github-pat',
      'private-key',
      'azure-ad-client-secret',
    ]) {
      expect(normalizeSarif(leak(rule, 1, empty)).findings[0]?.severity).toBe('critical');
    }
    expect(normalizeSarif(leak('slack-webhook-url', 1, empty)).findings[0]?.severity).toBe('high');
  });

  it('keeps two redacted secrets in one file apart (empty fingerprints, REDACTED snippet)', () => {
    const a = normalizeSarif(leak('generic-api-key', 2, empty)).findings[0];
    const b = normalizeSarif(leak('generic-api-key', 9, empty)).findings[0];
    expect(a?.fingerprint).not.toBe(b?.fingerprint);
  });

  it('uses the commit when scanning history', () => {
    const a = normalizeSarif(leak('generic-api-key', 2, { ...empty, commitSha: 'abc123' }));
    const b = normalizeSarif(leak('generic-api-key', 7, { ...empty, commitSha: 'abc123' }));
    expect(a.findings[0]?.fingerprint).toBe(b.findings[0]?.fingerprint);
  });
});

describe('normalizeSarif with real Opengrep output (ShiftGuard rule pack)', () => {
  const { findings, warnings } = normalizeSarif(fixture('opengrep.sarif'));

  it('reads code and pipeline findings with their own rule ids', () => {
    expect(warnings).toEqual([]);
    expect(findings).toHaveLength(8);
    expect(findings.every((f) => f.tool === 'opengrep')).toBe(true);
    expect(findings.map((f) => f.ruleId)).toContain('sg-ado-persist-credentials');
  });

  it('uses the rule description as title instead of the generic "Opengrep Finding"', () => {
    const sql = findings.find((f) => f.ruleId === 'sg-py-sql-injection');
    expect(sql?.title).toBe('SQL built with string formatting');
    expect(findings.some((f) => f.title.startsWith('Opengrep Finding'))).toBe(false);
  });

  it('takes severity from the rule security-severity score', () => {
    const by = (id: string): Finding | undefined => findings.find((f) => f.ruleId === id);
    expect(by('sg-ado-plaintext-secret-variable')).toMatchObject({
      severity: 'critical',
      severitySource: 'score',
    });
    expect(by('sg-py-sql-injection')).toMatchObject({ severity: 'high', file: 'app/views.py' });
    expect(by('sg-ado-container-not-pinned')?.severity).toBe('medium');
  });
});

describe('CWE ids', () => {
  it('reads them from the rule tags of Opengrep findings', () => {
    const { findings } = normalizeSarif(fixture('opengrep.sarif'));
    const ids = new Set(findings.flatMap((f) => f.cwe ?? []));
    expect(ids.has('CWE-78')).toBe(true);
    expect([...ids].every((id) => /^CWE-\d+$/.test(id))).toBe(true);
  });

  it('normalizes, deduplicates, caps and ignores anything else', () => {
    const tags = [
      'CWE-089: SQL Injection',
      'cwe-89',
      'security',
      42,
      'CWE-1',
      'CWE-2',
      'CWE-3',
      'CWE-4',
      'CWE-5',
    ];
    const log = sarif({
      tool: { driver: { name: 'Opengrep', rules: [{ id: 'R', properties: { tags } }] } },
      results: [{ ruleId: 'R', ruleIndex: 0, message: { text: 'x' } }],
    });
    expect(normalizeSarif(log).findings[0]?.cwe).toEqual([
      'CWE-89',
      'CWE-1',
      'CWE-2',
      'CWE-3',
      'CWE-4',
    ]);
    const none = sarif({
      tool: { driver: { name: 'Trivy' } },
      results: [{ ruleId: 'R', message: { text: 'x' } }],
    });
    expect(normalizeSarif(none).findings[0]?.cwe).toBeUndefined();
  });
});
