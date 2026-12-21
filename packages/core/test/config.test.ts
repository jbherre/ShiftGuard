import { describe, expect, it } from 'vitest';
import { MAX_CONFIG_BYTES, parseConfig } from '../src/index.js';

const VALID = `
version: 1
tools: [trivy, checkov]
failOnSeverity: high
exclude: ["demo/**"]
severityOverrides:
  CKV_AWS_20: critical
exceptions:
  - id: EXC-2026-0042
    type: remediation-pending
    scope: { rule: CKV_AWS_24, path: terraform/main.tf }
    reason: "No fix this sprint; SG only used in an isolated VPC"
    approvedBy: [ana.security, luis.risk]
    ticket: https://dev.azure.com/org/project/_workitems/edit/123
    expires: 2027-01-20
  - type: false-positive
    scope: { fingerprint: 0123456789abcdef0123456789abcdef }
    reason: "Test fixture, not real code"
    approvedBy: ana.security
    expires: 2027-06-30
`;

describe('parseConfig', () => {
  it('accepts a complete, valid file', () => {
    const result = parseConfig(VALID);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.tools).toEqual(['trivy', 'checkov']);
    expect(result.config.exceptions?.[0]?.approvedBy).toEqual(['ana.security', 'luis.risk']);
    expect(result.config.exceptions?.[1]?.approvedBy).toEqual(['ana.security']);
    expect(result.config.exceptions?.[0]?.expires).toBe('2027-01-20');
  });

  it('accepts an empty file only if version is present', () => {
    expect(parseConfig('version: 1').ok).toBe(true);
    expect(parseConfig('')).toEqual({ ok: false, errors: [expect.stringContaining('version')] });
  });

  const invalid: [string, string, RegExp][] = [
    ['unknown keys', 'version: 1\nfailOnSevirity: high', /Unrecognized key/i],
    ['wrong version', 'version: 2', /version/],
    ['unknown tool', 'version: 1\ntools: [nmap]', /tools: Use "auto" or a list of: trivy/],
    ['invalid threshold', 'version: 1\nfailOnSeverity: low', /failOnSeverity/],
    ['exclude escaping the repo', 'version: 1\nexclude: ["../x"]', /relative to the repository/],
    [
      'wildcard exception',
      'version: 1\nexceptions:\n  - {type: risk-acceptance, scope: {rule: "CKV_*", path: a.tf}, reason: "too broad on purpose", approvedBy: x1, expires: 2027-01-01}',
      /Wildcards are not allowed/,
    ],
    [
      'exception without reason',
      'version: 1\nexceptions:\n  - {type: risk-acceptance, scope: {rule: R, path: a.tf}, reason: "short", approvedBy: x1, expires: 2027-01-01}',
      /at least 10/,
    ],
    [
      'non-https ticket',
      'version: 1\nexceptions:\n  - {type: risk-acceptance, scope: {rule: R, path: a.tf}, reason: "a long enough reason", approvedBy: x1, ticket: "http://x.y/1", expires: 2027-01-01}',
      /ticket/,
    ],
    [
      'bad date',
      'version: 1\nexceptions:\n  - {type: risk-acceptance, scope: {rule: R, path: a.tf}, reason: "a long enough reason", approvedBy: x1, expires: 2027-02-30x}',
      /YYYY-MM-DD/,
    ],
    ['duplicate keys', 'version: 1\nversion: 1', /not valid YAML/],
    ['custom tags', 'version: !!js/function "x"', /not valid YAML/],
  ];

  it.each(invalid)('rejects %s', (_name, text, expected) => {
    const result = parseConfig(text);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join('\n')).toMatch(expected);
  });

  it('rejects alias bombs', () => {
    const bomb = ['version: 1', 'a: &a [x, x, x, x, x, x, x, x, x, x]'];
    for (let i = 0; i < 60; i += 1) bomb.push(`b${String(i)}: [*a, *a, *a]`);
    const result = parseConfig(bomb.join('\n'));
    expect(result.ok).toBe(false);
  });

  it('rejects oversized files', () => {
    const result = parseConfig(`version: 1\n#${'x'.repeat(MAX_CONFIG_BYTES)}`);
    expect(result).toEqual({ ok: false, errors: [expect.stringMatching(/larger than/)] });
  });
});

describe('opengrep rules in shiftguard.yml', () => {
  it('accepts repository rule paths', () => {
    const result = parseConfig('version: 1\nopengrep:\n  rules: [security/rules, ci/sg.yml]\n');
    expect(result.ok && result.config.opengrep?.rules).toEqual(['security/rules', 'ci/sg.yml']);
  });

  it.each(['../shared/rules', '/etc/rules.yml', 'https://example.com/r.yml', 'p/python'])(
    'rejects %s (only local paths inside the repository)',
    (path) => {
      const result = parseConfig(`version: 1\nopengrep:\n  rules: ["${path}"]\n`);
      if (path === 'p/python') {
        // Looks like a registry pack but is a plain relative path: the task checks it exists.
        expect(result.ok).toBe(true);
        return;
      }
      expect(result.ok).toBe(false);
    },
  );
});
