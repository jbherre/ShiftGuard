import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkContract, type ContractReport } from '../src/contract.ts';
import { applyUpdate, updateGitleaksRulesRow, type LockFile } from '../src/lock.ts';
import {
  bumpKind,
  chooseRelease,
  decideMerge,
  fill,
  gitBlobSha,
  healthProblems,
  parseChecksums,
  parseVersion,
  type ReleaseInfo,
} from '../src/policy.ts';

const NOW = new Date('2026-12-21T12:00:00Z');
const release = (
  tag: string,
  publishedAt: string,
  extra: Partial<ReleaseInfo> = {},
): ReleaseInfo => ({
  tag,
  publishedAt,
  draft: false,
  prerelease: false,
  ...extra,
});

describe('versions', () => {
  it('parses strict x.y.z only', () => {
    expect(parseVersion('0.77.0')).toEqual([0, 77, 0]);
    expect(parseVersion('v1.2.3')).toBeUndefined();
    expect(parseVersion('1.2')).toBeUndefined();
    expect(parseVersion('1.2.3-rc1')).toBeUndefined();
  });

  it.each([
    ['1.2.3', '1.2.4', 'patch'],
    ['1.2.3', '1.3.0', 'minor'],
    ['1.2.3', '2.0.0', 'major'],
    ['1.2.3', '1.2.3', 'none'],
    ['1.2.3', '1.2.2', 'downgrade'],
    ['1.2.3', 'weird', 'major'],
  ])('%s -> %s is %s', (from, to, kind) => {
    expect(bumpKind(from, to)).toBe(kind);
  });

  it('fills templates and refuses unknown placeholders', () => {
    expect(fill('trivy_{version}_Linux-64bit.tar.gz', { version: '0.78.0' })).toBe(
      'trivy_0.78.0_Linux-64bit.tar.gz',
    );
    expect(() => fill('{asset}.sig', { version: '1' })).toThrow(/Unknown placeholder/);
  });
});

describe('chooseRelease', () => {
  const releases = [
    release('v0.80.0', '2026-12-20T00:00:00Z'), // 1 day old: in cooldown
    release('v0.79.0', '2026-12-10T00:00:00Z'),
    release('v0.78.1', '2026-12-05T00:00:00Z'),
    release('v0.81.0-rc1', '2026-12-01T00:00:00Z', { prerelease: true }),
    release('v0.90.0', '2026-12-01T00:00:00Z', { draft: true }),
    release('helm-chart-1.0.0', '2026-11-01T00:00:00Z'),
    release('v0.70.0', '2026-01-01T00:00:00Z'),
  ];

  it('takes the newest stable release past its cooldown, newest first', () => {
    const choice = chooseRelease(releases, {
      tagTemplate: 'v{version}',
      current: '0.77.0',
      cooldownDays: 3,
      now: NOW,
    });
    expect(choice.take).toMatchObject({ version: '0.79.0', tag: 'v0.79.0' });
    expect(choice.ready.map((r) => r.version)).toEqual(['0.79.0', '0.78.1']);
    // The newer release still in cooldown is reported alongside.
    expect(choice.waiting).toEqual({ version: '0.80.0', readyOn: '2026-12-23' });
  });

  it('reports a newer release that still waits, and takes nothing older than the pin', () => {
    const choice = chooseRelease(releases, {
      tagTemplate: 'v{version}',
      current: '0.79.0',
      cooldownDays: 3,
      now: NOW,
    });
    expect(choice.take).toBeUndefined();
    expect(choice.waiting).toEqual({ version: '0.80.0', readyOn: '2026-12-23' });
  });

  it('supports tags without prefix and longer cooldowns', () => {
    const choice = chooseRelease([release('3.4.15', '2026-12-13T00:00:00Z')], {
      tagTemplate: '{version}',
      current: '3.4.5',
      cooldownDays: 14,
      now: NOW,
    });
    expect(choice).toMatchObject({ ready: [], waiting: { readyOn: '2026-12-27' } });
  });

  it('rejects a malformed pinned version', () => {
    expect(() =>
      chooseRelease([], {
        tagTemplate: 'v{version}',
        current: 'latest',
        cooldownDays: 3,
        now: NOW,
      }),
    ).toThrow(/not x\.y\.z/);
  });
});

describe('verification helpers', () => {
  it('parses sha256sum files', () => {
    const sums = parseChecksums(
      `${'a'.repeat(64)}  gitleaks_8.31.0_linux_x64.tar.gz\n${'b'.repeat(64)} *other.zip\nnoise\n`,
    );
    expect(sums.get('gitleaks_8.31.0_linux_x64.tar.gz')).toBe('a'.repeat(64));
    expect(sums.get('other.zip')).toBe('b'.repeat(64));
    expect(sums.size).toBe(2);
  });

  it('computes git blob ids like git hash-object', () => {
    const sha1 = (d: Buffer): string => createHash('sha1').update(d).digest('hex');
    // `printf 'hello\n' | git hash-object --stdin`
    expect(gitBlobSha(Buffer.from('hello\n'), sha1)).toBe(
      'ce013625030ba8dba906f756967f9e9ca394464a',
    );
  });

  it('flags archived repositories and license changes', () => {
    expect(
      healthProblems('x', { archived: false, license: 'MIT', expectedLicense: 'MIT' }),
    ).toEqual([]);
    expect(
      healthProblems('x', { archived: true, license: 'BUSL-1.1', expectedLicense: 'Apache-2.0' }),
    ).toEqual([
      'x: the upstream repository is archived (no more security fixes)',
      'x: license changed from Apache-2.0 to BUSL-1.1',
    ]);
  });
});

describe('decideMerge', () => {
  const ok = {
    bump: 'minor',
    verification: 'cosign-cert',
    verified: true,
    healthProblems: [],
    contractPassed: true,
  } as const;

  it('merges on its own only when every guarantee holds', () => {
    expect(decideMerge(ok)).toEqual({ autoMerge: true, reasons: [] });
  });

  it.each([
    [{ bump: 'major' as const }, /major version/],
    [{ verified: false }, /verification/],
    [{ contractPassed: false }, /contract test failed/],
    [{ healthProblems: ['x: license changed'] }, /license changed/],
    [{ bump: 'downgrade' as const }, /older/],
  ])('sends %o to a human', (change, reason) => {
    const decision = decideMerge({ ...ok, ...change });
    expect(decision.autoMerge).toBe(false);
    expect(decision.reasons.join('\n')).toMatch(reason);
  });
});

describe('lock edits', () => {
  const lock: LockFile = {
    $comment: 'keep me',
    tools: {
      checkov: {
        version: '3.4.5',
        platforms: {
          'linux-x64': {
            url: 'https://github.com/x/old.zip',
            sha256: 'a'.repeat(64),
            archive: 'zip',
            binary: 'checkov',
            minGlibc: '2.38',
          },
        },
      },
    },
  };

  it('changes version, url and sha256 and keeps how the tool is packaged', () => {
    const next = applyUpdate(lock, 'checkov', '3.4.20', {
      'linux-x64': { url: 'https://github.com/x/new.zip', sha256: 'b'.repeat(64) },
    });
    expect(next['$comment']).toBe('keep me');
    expect(next.tools['checkov']).toEqual({
      version: '3.4.20',
      platforms: {
        'linux-x64': {
          url: 'https://github.com/x/new.zip',
          sha256: 'b'.repeat(64),
          archive: 'zip',
          binary: 'checkov',
          minGlibc: '2.38',
        },
      },
    });
    expect(lock.tools['checkov']?.version).toBe('3.4.5');
  });

  it('refuses a partial update or an unknown tool', () => {
    expect(() => applyUpdate(lock, 'checkov', '3.4.20', {})).toThrow(/no verified download/);
    expect(() => applyUpdate(lock, 'nmap', '1.0.0', {})).toThrow(/not in tools.lock/);
  });

  it('updates the gitleaks row of the rules README', () => {
    const readme = [
      '| File | Source | Version | License | Git blob SHA |',
      '| `gitleaks.toml` | [x](https://github.com/gitleaks/gitleaks/blob/v8.30.1/config/gitleaks.toml) | v8.30.1 | [MIT](https://github.com/gitleaks/gitleaks/blob/v8.30.1/LICENSE) | `256f64790ea6d954f0041024be2938089ae1e7a7` |',
    ].join('\n');
    const next = updateGitleaksRulesRow(readme, '8.31.0', 'c'.repeat(40));
    expect(next).toContain('/v8.31.0/config/gitleaks.toml');
    expect(next).toContain('| v8.31.0 |');
    expect(next).toContain(`\`${'c'.repeat(40)}\``);
    expect(next).not.toContain('8.30.1');
    expect(() => updateGitleaksRulesRow('no table', '1.0.0', 'c'.repeat(40))).toThrow();
  });
});

describe('demo contract', () => {
  const report = (overrides: Partial<ContractReport> = {}): ContractReport => ({
    tools: ['trivy', 'checkov', 'gitleaks', 'opengrep'].map((name) => ({
      name,
      status: 'succeeded',
      findings: 1,
    })),
    findings: [
      { tool: 'trivy', ruleId: 'CVE-2024-1' },
      { tool: 'checkov', ruleId: 'CKV_DOCKER_2' },
      { tool: 'checkov', ruleId: 'CKV_AWS_24' },
      { tool: 'gitleaks', ruleId: 'generic-api-key' },
      { tool: 'opengrep', ruleId: 'sg-py-sql-injection' },
      { tool: 'opengrep', ruleId: 'sg-py-command-injection' },
      { tool: 'opengrep', ruleId: 'sg-ado-persist-credentials' },
    ],
    ...overrides,
  });

  it('passes when every planted finding is still found', () => {
    expect(checkContract(report())).toEqual([]);
  });

  it('reports scanners that failed, did not run or lost expected findings', () => {
    const problems = checkContract(
      report({
        tools: [
          { name: 'trivy', status: 'failed', findings: 0, error: 'flag removed' },
          { name: 'checkov', status: 'succeeded', findings: 1 },
          { name: 'gitleaks', status: 'succeeded', findings: 0 },
        ],
        findings: [{ tool: 'checkov', ruleId: 'CKV_DOCKER_2' }],
      }),
    );
    expect(problems).toEqual([
      'trivy: failed (flag removed)',
      'checkov: expected a "CKV_AWS_*" finding in the demo',
      'gitleaks: expected a "generic-api-key" finding in the demo',
      'opengrep: did not run',
    ]);
  });
});
