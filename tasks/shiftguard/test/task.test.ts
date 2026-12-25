import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { Finding, ScanReport, ToolName } from '@shiftguard/core';
import { neutralizeLoggingCommands, SanitizingStream, scannerEnv } from '../src/exec/sanitize.js';
import { FileTooLargeError, readTextFile } from '../src/io/read-text.js';
import { renderConsoleSummary } from '../src/report/console.js';
import { escapeMarkdown, renderSummary } from '../src/report/markdown.js';
import type { DetectResult } from '../src/detect/inventory.js';
import {
  ConfigurationError,
  runShiftGuard,
  type ExceptionRegistry,
  type RunDeps,
} from '../src/run.js';
import { ChecksumMismatchError, installTool, type InstallerDeps } from '../src/tools/installer.js';
import {
  assertCompatible,
  platformKey,
  resolveToolEntry,
  runtimeGlibc,
  TOOLS_LOCK,
  type ToolsLock,
} from '../src/tools/lock.js';
import { buildCommand, buildCommands } from '../src/tools/scanners.js';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const NOW = new Date('2026-12-21T12:00:00Z');

/** Maps the SARIF path a scanner writes to its recorded fixture. */
function fixtureFor(sarifPath: string): string {
  if (sarifPath.endsWith('results_sarif.sarif')) return 'checkov.sarif';
  return sarifPath.slice(sarifPath.lastIndexOf('/') + 1);
}

describe('logging command sanitization', () => {
  it('neutralizes ##vso and ##[ commands from scanner output', () => {
    const evil = 'file ##vso[task.setvariable variable=x]pwned and ##[error]fake';
    const safe = neutralizeLoggingCommands(evil);
    expect(safe).not.toMatch(/##vso\[/);
    expect(safe).not.toMatch(/##\[/);
    expect(neutralizeLoggingCommands('##VSO[task.complete]')).not.toMatch(/##vso\[/i);
  });

  it('streams line by line, including a trailing partial line', async () => {
    const lines: string[] = [];
    const stream = new SanitizingStream((l) => lines.push(l));
    stream.write('one\n##vso[task.complete]two');
    stream.write('\nthree');
    await new Promise<void>((resolve) => stream.end(resolve));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('one');
    expect(lines[1]).not.toMatch(/##vso\[/);
    expect(lines[2]).toBe('three');
  });

  it('passes scanners only a minimal environment', () => {
    const env = scannerEnv({
      PATH: '/usr/bin',
      HOME: '/home/agent',
      HTTPS_PROXY: 'http://proxy',
      TRIVY_DB_REPOSITORY: 'mirror',
      CKV_FRAMEWORK: 'terraform',
      SYSTEM_ACCESSTOKEN: 'secret',
      MY_SECRET: 'secret',
      UNDEFINED_ONE: undefined,
    });
    expect(Object.keys(env).sort()).toEqual([
      'CKV_FRAMEWORK',
      'HOME',
      'HTTPS_PROXY',
      'PATH',
      'TRIVY_DB_REPOSITORY',
    ]);
  });
});

describe('tools lock', () => {
  it('pins https GitHub downloads with sha256 for Linux', () => {
    expect(resolveToolEntry('trivy', 'linux-x64').entry.url).toMatch(/^https:\/\/github\.com\//);
    expect(resolveToolEntry('checkov', 'linux-x64').version).toBe(TOOLS_LOCK.tools.checkov.version);
    expect(platformKey('linux', 'arm64')).toBe('linux-arm64');
  });

  it('checks the glibc a binary needs before downloading it', () => {
    const { version, entry } = resolveToolEntry('checkov', 'linux-x64');
    expect(entry.minGlibc).toBe('2.38');
    expect(() => {
      assertCompatible('checkov', version, entry, '2.39');
    }).not.toThrow();
    expect(() => {
      assertCompatible('checkov', version, entry, '3.0');
    }).not.toThrow();
    expect(() => {
      assertCompatible('checkov', version, entry, '2.35');
    }).toThrow(/needs glibc 2\.38 or newer; this agent has 2\.35\. Use ubuntu-latest/);
    expect(() => {
      assertCompatible('checkov', version, entry, undefined);
    }).toThrow(/no glibc/);
    const trivy = resolveToolEntry('trivy', 'linux-x64');
    expect(() => {
      assertCompatible('trivy', trivy.version, trivy.entry, undefined);
    }).not.toThrow();
    expect(typeof runtimeGlibc()).toMatch(/string|undefined/);
  });

  it('explains unsupported agents', () => {
    expect(() => resolveToolEntry('checkov', 'darwin-arm64')).toThrow(
      /not available for darwin-arm64.*linux-x64/,
    );
  });
});

describe('scanner commands', () => {
  const paths = {
    sourceDir: '/repo',
    workDir: '/tmp/w',
    cacheDir: '/cache',
    assetsDir: '/task/rules',
    isolatedDir: '/tmp/w/isolated',
  };

  it.each(['trivy', 'checkov'] as ToolName[])(
    '%s runs offline-friendly, on the repository, without telemetry',
    (tool) => {
      const cmd = buildCommand(tool, paths, { opengrepRules: [], ownSettingsOnly: true });
      expect(cmd.sarifPath.startsWith('/tmp/w/')).toBe(true);
      expect(cmd.args).toContain(
        tool === 'trivy' ? '.' : '--directory=/tmp/w/isolated/shiftguard-repository',
      );
      expect(cmd.args.join(' ')).toMatch(
        tool === 'trivy' ? /--disable-telemetry/ : /--skip-download/,
      );
    },
  );

  it('trivy and checkov do not read settings of the repository when a registry governs', () => {
    const strict = { opengrepRules: [], ownSettingsOnly: true };
    const { args } = buildCommand('trivy', paths, strict);
    for (const flag of ['--config', '--ignorefile']) expect(args[args.indexOf(flag) + 1]).toBe('');
    // Checkov looks in the working folder and in the argument after "--directory".
    const checkov = buildCommand('checkov', paths, strict);
    expect(checkov.isolated).toEqual({ cwd: '/tmp/w/isolated', root: 'shiftguard-repository' });
    expect(checkov.args).not.toContain('--directory');
    // Without one, everything as before.
    expect(buildCommand('trivy', paths).args).not.toContain('--ignorefile');
    const before = buildCommand('checkov', paths);
    expect(before.isolated).toBeUndefined();
    expect(before.args.slice(0, 2)).toEqual(['--directory', '.']);
  });

  it('opengrep uses the pinned pack, ignores in-code suppressions and runs repo rules apart', () => {
    const [cmd, own, ...rest] = buildCommands('opengrep', paths, {
      opengrepRules: ['p/python', 'ci/rules'],
    });
    if (cmd === undefined || own === undefined) throw new Error('two commands');
    expect(rest).toEqual([]);
    expect(buildCommands('opengrep', paths, { opengrepRules: [] })).toHaveLength(1);
    expect(own.sarifPath).toBe('/tmp/w/opengrep-repository.sarif');
    expect(own.args.join(' ')).toContain('--config ./p/python --config ./ci/rules');
    expect(own.args.join(' ')).not.toContain('/task/rules/opengrep');
    expect(own.args).toContain('--disable-nosem');
    expect(cmd.sarifPath).toBe('/tmp/w/opengrep.sarif');
    const args = cmd.args.join(' ');
    expect(args).toContain('--config /task/rules/opengrep');
    expect(args).toContain('--disable-nosem');
    expect(args).toContain('--x-ignore-semgrepignore-files');
    expect(args).toContain('--no-rewrite-rule-ids');
    expect(cmd.args.at(-1)).toBe('.');
  });

  it('gitleaks ignores repository-controlled config and allowlists, and redacts', () => {
    const cmd = buildCommand('gitleaks', paths);
    expect(cmd.sarifPath).toBe('/tmp/w/gitleaks.sarif');
    const args = cmd.args.join(' ');
    expect(args).toContain('--config /task/rules/gitleaks.toml');
    expect(args).toContain('--gitleaks-ignore-path /tmp/w');
    expect(args).toContain('--ignore-gitleaks-allow');
    expect(args).toContain('--redact=100');
    expect(cmd.args.slice(0, 2)).toEqual(['dir', '.']);
  });
});

describe('installTool', () => {
  async function fakeArchive(): Promise<{ dir: string; archive: string; sha: string }> {
    const dir = await mkdtemp(join(tmpdir(), 'sg-install-'));
    const archive = join(dir, 'download.bin');
    await writeFile(archive, 'archive-bytes');
    const sha = createHash('sha256').update('archive-bytes').digest('hex');
    return { dir, archive, sha };
  }

  function lockWith(sha: string): ToolsLock {
    return {
      tools: {
        trivy: {
          version: '1.2.3',
          platforms: {
            'linux-x64': {
              url: 'https://github.com/a/b/releases/download/v1/trivy.tar.gz',
              sha256: sha,
              archive: 'tar.gz',
              binary: 'trivy',
            },
          },
        },
        checkov: { version: '1.0.0', platforms: {} },
        gitleaks: { version: '1.0.0', platforms: {} },
        opengrep: { version: '1.0.0', platforms: {} },
      },
    };
  }

  async function deps(
    archive: string,
    cachedDir?: string,
  ): Promise<InstallerDeps & { extractDir: string }> {
    const extractDir = await mkdtemp(join(tmpdir(), 'sg-extract-'));
    await mkdir(join(extractDir, 'nested'), { recursive: true });
    await writeFile(join(extractDir, 'nested', 'trivy'), '#!/bin/sh\n');
    return {
      extractDir,
      findCached: () => cachedDir,
      download: vi.fn(() => Promise.resolve(archive)),
      cacheFile: vi.fn(async (file: string, fileName: string) => {
        const dir = await mkdtemp(join(tmpdir(), 'sg-cache-'));
        await writeFile(join(dir, fileName), await readFile(file));
        return dir;
      }),
      extract: vi.fn(() => Promise.resolve(extractDir)),
      log: vi.fn(),
      warn: vi.fn(),
    };
  }

  it('downloads, verifies, caches and finds the binary', async () => {
    const { archive, sha } = await fakeArchive();
    const d = await deps(archive);
    const tool = await installTool('trivy', d, 'linux-x64', lockWith(sha));
    expect(tool).toMatchObject({ name: 'trivy', version: '1.2.3' });
    expect(tool.path).toBe(join(d.extractDir, 'nested', 'trivy'));
    expect(d.download).toHaveBeenCalledOnce();
    expect(d.cacheFile).toHaveBeenCalledOnce();
  });

  it('refuses a download whose hash does not match', async () => {
    const { archive } = await fakeArchive();
    const d = await deps(archive);
    await expect(
      installTool('trivy', d, 'linux-x64', lockWith('0'.repeat(64))),
    ).rejects.toBeInstanceOf(ChecksumMismatchError);
    expect(d.extract).not.toHaveBeenCalled();
  });

  it('reuses a verified cache without downloading', async () => {
    const { dir, archive, sha } = await fakeArchive();
    await writeFile(join(dir, 'trivy.tar.gz'), await readFile(archive));
    const d = await deps(archive, dir);
    await installTool('trivy', d, 'linux-x64', lockWith(sha));
    expect(d.download).not.toHaveBeenCalled();
  });

  it('detects a tampered cache and downloads again', async () => {
    const { dir, archive, sha } = await fakeArchive();
    await writeFile(join(dir, 'trivy.tar.gz'), 'tampered');
    const d = await deps(archive, dir);
    await installTool('trivy', d, 'linux-x64', lockWith(sha));
    expect(d.warn).toHaveBeenCalledWith(expect.stringMatching(/failed verification/));
    expect(d.download).toHaveBeenCalledOnce();
  });

  it('fails when the archive has no binary', async () => {
    const { archive, sha } = await fakeArchive();
    const d = await deps(archive);
    d.extract = vi.fn(() => mkdtemp(join(tmpdir(), 'sg-empty-')));
    await expect(installTool('trivy', d, 'linux-x64', lockWith(sha))).rejects.toThrow(
      /expected binary/,
    );
  });
});

describe('runShiftGuard', () => {
  function makeDeps(
    options: {
      config?: string;
      exitCode?: number;
      missingSarif?: ToolName;
      detect?: DetectResult;
      exec?: RunDeps['exec'];
    } = {},
  ): RunDeps {
    const files: Record<string, string | undefined> = {};
    return {
      paths: {
        sourceDir: '/repo',
        workDir: '/work',
        cacheDir: '/cache',
        assetsDir: '/task/rules',
        isolatedDir: '/work/isolated',
      },
      isNamedRepository: () => Promise.resolve(true),
      readText: async (path) => {
        if (path === '/repo/shiftguard.yml' || path === '/repo/policies/sg.yml')
          return options.config;
        if (path === '/work/trivy.sarif' && options.missingSarif !== 'trivy')
          return readFile(join(FIXTURES, 'trivy.sarif'), 'utf8');
        if (path === '/work/checkov/results_sarif.sarif' && options.missingSarif !== 'checkov')
          return readFile(join(FIXTURES, 'checkov.sarif'), 'utf8');
        if (path === '/work/gitleaks.sarif' && options.missingSarif !== 'gitleaks')
          return readFile(join(FIXTURES, 'gitleaks.sarif'), 'utf8');
        if (path === '/work/opengrep.sarif' && options.missingSarif !== 'opengrep')
          return readFile(join(FIXTURES, 'opengrep.sarif'), 'utf8');
        return files[path];
      },
      install: (tool) =>
        Promise.resolve({
          name: tool,
          version: tool === 'trivy' ? '0.77.0' : '3.4.5',
          path: `/bin/${tool}`,
        }),
      exec: options.exec ?? (() => Promise.resolve(options.exitCode ?? 0)),
      resolveInRepo: (path) => Promise.resolve(path),
      detectTools: vi.fn((candidates: readonly ToolName[]) =>
        Promise.resolve(
          options.detect ?? {
            selected: [...candidates],
            skipped: [],
            evidence: {},
            complete: true,
          },
        ),
      ),
      now: () => NOW,
      log: vi.fn(),
      warn: vi.fn(),
      group: (_t, fn) => fn(),
    };
  }

  it('fails the gate on the vulnerable demo with defaults', async () => {
    const { report, sarif, errors } = await runShiftGuard(
      { tools: '', failOnSeverity: '', configFile: '' },
      makeDeps(),
    );
    expect(errors).toEqual([]);
    expect(report.gate.status).toBe('failed');
    expect(report.policy).toMatchObject({
      failOnSeverity: 'high',
      configFile: null,
      sources: { failOnSeverity: 'default' },
    });
    expect(report.summary.total).toBe(49);
    expect(report.tools.map((t) => [t.name, t.status, t.findings])).toEqual([
      ['trivy', 'succeeded', 18],
      ['checkov', 'succeeded', 22],
      ['gitleaks', 'succeeded', 1],
      ['opengrep', 'succeeded', 8],
    ]);
    expect((sarif as { runs: unknown[] }).runs).toHaveLength(4);
  });

  describe('with a registry of exceptions', () => {
    const inputs = {
      ...{ tools: 'trivy', failOnSeverity: '', configFile: '', governance: 'azure-devops' },
      ...{ organization: 'contoso', project: 'Store', source: { repository: 'web' } },
    };
    const registryOf = (
      finding: Pick<Finding, 'fingerprint' | 'tool' | 'ruleId' | 'file'>,
      roles: ('security' | 'risk')[],
    ): ExceptionRegistry => ({
      exceptionsFor: (prints) =>
        Promise.resolve({
          problems: ['one that is not valid'],
          registered: prints.has(finding.fingerprint)
            ? [
                {
                  ...{ requester: 'dev', renewals: 0, approvedAt: NOW.toISOString() },
                  approvers: roles.map((r) => ({ by: `who-${r}`, name: r, stages: [r] })),
                  file: {
                    ...{ schemaVersion: 1, id: 'EXC-2026-0042', createdAt: NOW.toISOString() },
                    target: {
                      ...{ repository: 'contoso/Store/web', pipeline: 'contoso/Store/1' },
                      ...{
                        fingerprint: finding.fingerprint,
                        tool: finding.tool,
                        ruleId: finding.ruleId,
                      },
                      ...(finding.file === undefined ? {} : { file: finding.file }),
                      ...{ title: 'x', severity: 'low' },
                    },
                    draft: {
                      type: 'false-positive',
                      ...{ reason: 'The function is never called.', expires: '2026-12-30' },
                      evidence: 'Checked by hand in every call.',
                    },
                  },
                },
              ]
            : [],
        }),
    });
    const high = async () => {
      const { report } = await runShiftGuard({ ...inputs, governance: '' }, makeDeps());
      expect(report.policy.governance).toBe('file');
      const found = report.findings.find((f) => f.severity === 'high');
      if (found === undefined) throw new Error('the fixture has a high finding');
      return found;
    };

    it('applies what two people approved, and only that', async () => {
      const finding = await high();
      const config = `version: 1\nexceptions:\n  - type: false-positive\n    scope: { fingerprint: ${finding.fingerprint} }\n    reason: Written by hand here\n    approvedBy: me\n    expires: 2026-12-30\n`;
      const run = async (registry: ExceptionRegistry) => {
        const deps = { ...makeDeps({ config }), openRegistry: () => Promise.resolve(registry) };
        const { report } = await runShiftGuard(inputs, deps);
        return {
          ...{ policy: report.policy, warnings: report.warnings.join('\n') },
          suppression: report.findings.find((f) => f.fingerprint === finding.fingerprint)
            ?.suppression,
        };
      };
      const two = await run(registryOf(finding, ['security', 'risk']));
      expect(two.policy.governance).toBe('azure-devops');
      expect(two.suppression).toMatchObject({
        exceptionId: 'EXC-2026-0042',
        approvedBy: ['SecurityApprover', 'RiskOwner'],
      });
      expect(two.warnings).toMatch(/shiftguard\.yml: exceptions not applied/);
      expect(two.warnings).toContain('one that is not valid');
      // The file says that it is low; the scan, that it is high.
      const one = await run(registryOf(finding, ['security']));
      expect(one.suppression).toBeUndefined();
      expect(one.warnings).toMatch(/EXC-2026-0042 is not applied: a high finding needs/);
    });

    it('suppresses nothing when the registry fails halfway or the repository is unknown', async () => {
      const deps = (exceptionsFor: ExceptionRegistry['exceptionsFor']) => ({
        ...makeDeps(),
        openRegistry: () => Promise.resolve({ exceptionsFor }),
      });
      const failed = await runShiftGuard(
        inputs,
        deps(() => Promise.reject(new Error('HTTP 500'))),
      );
      expect(failed.report.summary.suppressed).toBe(0);
      expect(failed.report.warnings).toContain('Exceptions are not applied: HTTP 500');
      const lost = await runShiftGuard(
        { ...inputs, source: {} },
        deps(() => Promise.resolve({ registered: [], problems: [] })),
      );
      expect(lost.report.warnings.join()).toMatch(/the repository is unknown/);
      const open = vi.fn(() => Promise.resolve({ registered: [], problems: [] }));
      const other = { ...deps(open), isNamedRepository: () => Promise.resolve(false) };
      const { report } = await runShiftGuard(inputs, other);
      expect(report.warnings.join()).toMatch(/the sources folder is not a checkout of web/);
      expect(open).not.toHaveBeenCalled();
    });

    it('does not let the file of the repository silence anything', async () => {
      const finding = await high();
      const config = `
version: 1
tools: [gitleaks]
failOnSeverity: none
exclude: ["**"]
severityOverrides:
  ${finding.ruleId}: info
`;
      const run = async (registry: ExceptionRegistry, text = config) => {
        const deps = {
          ...makeDeps({ config: text }),
          openRegistry: () => Promise.resolve(registry),
        };
        return (await runShiftGuard({ ...inputs, tools: '' }, deps)).report;
      };
      const none = { exceptionsFor: () => Promise.resolve({ registered: [], problems: [] }) };
      const report = await run(none);
      expect(report.gate).toMatchObject({ status: 'failed', threshold: 'high' });
      expect(report.summary.excluded).toBe(0);
      expect(report.tools).toHaveLength(4);
      expect(report.findings.find((f) => f.fingerprint === finding.fingerprint)?.severity).toBe(
        'high',
      );
      expect(report.warnings.join()).toMatch(/exclude, tools, failOnSeverity not applied/);
      // Stricter is fine, and what the project excludes counts.
      const strict = `version: 1\nfailOnSeverity: medium\nseverityOverrides:\n  ${finding.ruleId}: critical\n`;
      const project: ExceptionRegistry = {
        ...none,
        config: {
          ...{ schemaVersion: 1, governance: 'azure-devops', exclude: ['demo/terraform/**'] },
          approvers: { security: { id: 'a', name: 'a' }, risk: { id: 'b', name: 'b' } },
        },
      };
      const stricter = await run(project, strict);
      expect(stricter.gate.threshold).toBe('medium');
      expect(stricter.summary.excluded).toBeGreaterThan(0);
      expect(stricter.findings.find((f) => f.fingerprint === finding.fingerprint)).toMatchObject({
        ...{ severity: 'critical', severitySource: 'override' },
      });
      const deps = { ...makeDeps(), openRegistry: () => Promise.resolve(project) };
      expect((await runShiftGuard(inputs, deps)).report.policy.exclude).toEqual([
        'demo/terraform/**',
      ]);
    });

    it('stops without a registry it can read, or a mode it does not know', async () => {
      const broken = {
        ...makeDeps(),
        openRegistry: () => Promise.reject(new Error('HTTP 404')),
      };
      await expect(runShiftGuard(inputs, broken)).rejects.toThrow(/cannot be read: HTTP 404/);
      await expect(runShiftGuard(inputs, makeDeps())).rejects.toThrow(/No registry/);
      await expect(runShiftGuard({ ...inputs, governance: 'yes' }, makeDeps())).rejects.toThrow(
        /governance must be one of/,
      );
    });

    it('does not let a repository be laxer than the project', async () => {
      const registry: ExceptionRegistry = {
        config: {
          ...{ schemaVersion: 1, governance: 'azure-devops', failOnSeverity: 'high' },
          approvers: { security: { id: 'a', name: 'a' }, risk: { id: 'b', name: 'b' } },
        },
        exceptionsFor: () => Promise.resolve({ registered: [], problems: [] }),
      };
      const run = async (failOnSeverity: string) => {
        const deps = { ...makeDeps(), openRegistry: () => Promise.resolve(registry) };
        return (await runShiftGuard({ ...inputs, failOnSeverity }, deps)).report.gate.threshold;
      };
      expect(await run('none')).toBe('high');
      expect(await run('critical')).toBe('high');
      expect(await run('medium')).toBe('medium');
    });
  });

  it('auto mode runs only the tools with something to scan', async () => {
    const deps = makeDeps({
      detect: {
        selected: ['trivy', 'gitleaks'],
        skipped: [{ tool: 'checkov', reason: 'no files for infrastructure as code' }],
        evidence: { trivy: 'app/package-lock.json', gitleaks: 'always' },
        complete: true,
      },
    });
    const { report, sarif } = await runShiftGuard(
      { tools: 'auto', failOnSeverity: '', configFile: '' },
      deps,
    );
    expect(report.policy).toMatchObject({ toolSelection: 'auto', sources: { tools: 'input' } });
    expect(report.tools.map((t) => [t.name, t.status])).toEqual([
      ['checkov', 'skipped'],
      ['trivy', 'succeeded'],
      ['gitleaks', 'succeeded'],
    ]);
    expect(report.tools[0]?.reason).toMatch(/infrastructure/);
    expect((sarif as { runs: unknown[] }).runs).toHaveLength(2);
    expect(deps.log).toHaveBeenCalledWith('auto: trivy runs (app/package-lock.json)');
  });

  it('auto mode reports why it ran everything', async () => {
    const deps = makeDeps({
      detect: {
        selected: ['trivy', 'checkov', 'gitleaks', 'opengrep'],
        skipped: [],
        evidence: {},
        complete: false,
        warning: 'Repository has more than 10 entries; running every tool',
      },
    });
    const { report } = await runShiftGuard({ tools: '', failOnSeverity: '', configFile: '' }, deps);
    expect(deps.warn).toHaveBeenCalledWith(expect.stringMatching(/running every tool/));
    expect(report.warnings).toContain('Repository has more than 10 entries; running every tool');
  });

  it('refuses repository rules that leave the repository', async () => {
    const deps = makeDeps({ config: 'version: 1\nopengrep:\n  rules: [linked/rules]\n' });
    deps.resolveInRepo = () => Promise.resolve(undefined);
    await expect(
      runShiftGuard({ tools: '', failOnSeverity: '', configFile: '' }, deps),
    ).rejects.toThrow(/does not exist or points outside the repository/);
  });

  it('an explicit tool list skips detection', async () => {
    const deps = makeDeps();
    await runShiftGuard({ tools: 'gitleaks', failOnSeverity: '', configFile: '' }, deps);
    expect(deps.detectTools).not.toHaveBeenCalled();
  });

  it('passes each scanner its time budget and fails closed when it runs out', async () => {
    const budgets: number[] = [];
    const deps = makeDeps({
      exec: (_b, _a, _c, timeoutMs) => {
        budgets.push(timeoutMs);
        return budgets.length === 1
          ? Promise.reject(new Error('stopped after 20 minute(s) (time budget exceeded)'))
          : Promise.resolve(0);
      },
    });
    const { report, errors } = await runShiftGuard(
      { tools: '', failOnSeverity: '', configFile: '' },
      deps,
    );
    expect(budgets).toEqual([20 * 60_000, 20 * 60_000, 10 * 60_000, 20 * 60_000]);
    expect(errors).toEqual(['trivy: stopped after 20 minute(s) (time budget exceeded)']);
    expect(report.gate.status).toBe('failed');
  });

  it('applies shiftguard.yml: excludes, overrides and exceptions', async () => {
    const config = `
version: 1
tools: [trivy, checkov, gitleaks]
failOnSeverity: critical
exclude: ["demo/app/**"]
severityOverrides:
  CKV_DOCKER_2: critical
exceptions:
  - id: EXC-2026-0001
    type: risk-acceptance
    scope: { rule: CKV_AWS_24, path: demo/terraform/main.tf }
    reason: "Bastion host behind a VPN"
    approvedBy: ana.security
    expires: 2027-01-31
`;
    const { report } = await runShiftGuard(
      { tools: '', failOnSeverity: '', configFile: '' },
      makeDeps({ config }),
    );
    expect(report.policy).toMatchObject({
      configFile: 'shiftguard.yml',
      failOnSeverity: 'critical',
    });
    expect(report.summary.excluded).toBe(18);
    expect(report.summary.suppressed).toBe(1);
    expect(report.exceptions[0]).toMatchObject({ id: 'EXC-2026-0001', status: 'active' });
    expect(report.findings.find((f) => f.ruleId === 'CKV_DOCKER_2')?.severity).toBe('critical');
    expect(report.gate).toMatchObject({ status: 'failed', blocking: 1 });
  });

  it('lets task inputs win and supports report-only mode', async () => {
    const { report } = await runShiftGuard(
      { tools: 'checkov', failOnSeverity: 'none', configFile: 'policies/sg.yml' },
      makeDeps({ config: 'version: 1\ntools: [trivy]' }),
    );
    expect(report.policy.tools).toEqual(['checkov']);
    expect(report.gate.status).toBe('passed-with-issues');
  });

  it('fails closed when a scanner breaks', async () => {
    const exit = await runShiftGuard(
      { tools: 'trivy', failOnSeverity: 'none', configFile: '' },
      makeDeps({ exitCode: 2 }),
    );
    expect(exit.report.gate.status).toBe('failed');
    expect(exit.errors[0]).toMatch(/trivy exited with code 2/);

    const missing = await runShiftGuard(
      { tools: 'checkov', failOnSeverity: '', configFile: '' },
      makeDeps({ missingSarif: 'checkov' }),
    );
    expect(missing.errors[0]).toMatch(/did not produce a SARIF/);
    expect(missing.report.tools[0]).toMatchObject({ status: 'failed', version: '3.4.5' });
  });

  it('rejects invalid configuration with clear errors', async () => {
    await expect(
      runShiftGuard(
        { tools: '', failOnSeverity: '', configFile: '' },
        makeDeps({ config: 'version: 1\nfoo: bar' }),
      ),
    ).rejects.toThrow(/shiftguard\.yml: \(root\): Unrecognized key/);
    await expect(
      runShiftGuard({ tools: 'nmap', failOnSeverity: '', configFile: '' }, makeDeps()),
    ).rejects.toBeInstanceOf(ConfigurationError);
    await expect(
      runShiftGuard({ tools: '', failOnSeverity: '', configFile: 'missing.yml' }, makeDeps()),
    ).rejects.toThrow(/not found/);
  });

  it('refuses a policy file outside the repository', async () => {
    await expect(
      runShiftGuard(
        { tools: '', failOnSeverity: '', configFile: '../../etc/shiftguard.yml' },
        makeDeps(),
      ),
    ).rejects.toThrow(/inside the repository/);
  });
});

describe('summaries', () => {
  async function demoReport(): Promise<ScanReport> {
    const deps: RunDeps = {
      paths: {
        sourceDir: '/repo',
        workDir: '/work',
        cacheDir: '/cache',
        assetsDir: '/task/rules',
        isolatedDir: '/work/isolated',
      },
      isNamedRepository: () => Promise.resolve(true),
      readText: (path) =>
        path.endsWith('.sarif')
          ? readFile(join(FIXTURES, fixtureFor(path)), 'utf8')
          : Promise.resolve(undefined),
      install: (tool) => Promise.resolve({ name: tool, version: '1', path: '/bin/x' }),
      exec: () => Promise.resolve(0),
      resolveInRepo: (path) => Promise.resolve(path),
      detectTools: (candidates) =>
        Promise.resolve({ selected: [...candidates], skipped: [], evidence: {}, complete: true }),
      now: () => NOW,
      log: () => undefined,
      warn: () => undefined,
      group: (_t, fn) => fn(),
    };
    return (await runShiftGuard({ tools: '', failOnSeverity: '', configFile: '' }, deps)).report;
  }

  it('renders the run summary markdown with totals and top findings', async () => {
    const md = renderSummary(await demoReport(), 'en', 5);
    expect(md).toMatch(/❌ \*\*Failed\*\*/);
    expect(md).toMatch(/\| 🟥 critical \| 🟧 high/);
    expect(md.match(/^\| \S+ (critical|high|medium|low|info) \| `/gmu)?.length).toBe(5);
    expect(md).toMatch(/ShiftGuard\*\* tab/);
  });

  it('escapes untrusted text in markdown', () => {
    expect(escapeMarkdown('<img src=x onerror=alert(1)> | [link](javascript:x)')).toBe(
      '\\<img src=x onerror=alert\\(1\\)\\> \\| \\[link\\]\\(javascript:x\\)',
    );
    expect(escapeMarkdown('a'.repeat(200), 10)).toHaveLength(10);
  });

  it('renders the console table', async () => {
    const text = renderConsoleSummary(await demoReport());
    expect(text).toMatch(/CRITICAL/);
    expect(text).toMatch(/Gate: .*FAILED/);
  });
});

describe('summary variants', () => {
  function report(overrides: Partial<ScanReport>): ScanReport {
    return {
      schemaVersion: 1,
      generatedAt: NOW.toISOString(),
      gate: { status: 'passed', threshold: 'high', blocking: 0 },
      policy: {
        tools: ['trivy'],
        toolSelection: 'explicit',
        failOnSeverity: 'high',
        exclude: [],
        sources: { tools: 'default', failOnSeverity: 'default' },
        configFile: 'shiftguard.yml',
      },
      summary: {
        total: 0,
        active: 0,
        suppressed: 0,
        blocking: 0,
        excluded: 0,
        bySeverity: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
        byTool: {},
      },
      tools: [{ name: 'trivy', status: 'succeeded', durationMs: 1, findings: 0 }],
      findings: [],
      exceptions: [],
      warnings: [],
      ...overrides,
    };
  }

  it('renders a clean pass without a findings table', () => {
    const md = renderSummary(report({}));
    expect(md).toMatch(/✅ \*\*Passed\*\*/);
    expect(md).not.toMatch(/Top findings/);
    expect(md).toMatch(/Policy source: shiftguard\.yml/);
    expect(renderConsoleSummary(report({}))).toMatch(/Gate: .*PASSED/);
  });

  it('renders passed-with-issues, packages, file-less findings and exceptions', () => {
    const r = report({
      gate: { status: 'passed-with-issues', threshold: 'critical', blocking: 0 },
      policy: { ...report({}).policy, configFile: null },
      findings: [
        {
          fingerprint: 'a'.repeat(32),
          tool: 'trivy',
          ruleId: 'CVE-2024-1',
          title: 'lodash prototype pollution',
          message: '',
          severity: 'high',
          severitySource: 'tool-tag',
          file: 'package-lock.json',
          package: { name: 'lodash', installedVersion: '4.17.15', fixedVersion: '4.17.21' },
        },
        {
          fingerprint: 'b'.repeat(32),
          tool: 'trivy',
          ruleId: 'CVE-2024-2',
          title: 'no location',
          message: '',
          severity: 'low',
          severitySource: 'tool-tag',
          package: { name: 'x' },
        },
      ],
      exceptions: [
        { index: 0, status: 'active', daysLeft: 20, suppressed: [], problems: [] },
        { index: 1, status: 'expired', daysLeft: -1, suppressed: [], problems: [] },
      ],
    });
    const md = renderSummary(r);
    expect(md).toMatch(/⚠️ \*\*Passed with issues\*\*/);
    expect(md).toMatch(/lodash 4\.17\.15 → 4\.17\.21/);
    expect(md).toMatch(/\| — \| trivy \|/);
    expect(md).toMatch(/Exceptions: 1 active, 1 expired or rejected/);
    expect(md).toMatch(/task inputs \/ defaults/);
    expect(renderConsoleSummary(r)).toMatch(/PASSED WITH ISSUES/);
  });

  it('accepts Buffer chunks in the sanitizing stream', async () => {
    const lines: string[] = [];
    const stream = new SanitizingStream((l) => lines.push(l));
    stream.write(Buffer.from('bytes\n'));
    await new Promise<void>((resolve) => stream.end(resolve));
    expect(lines).toEqual(['bytes']);
  });
});

describe('readTextFile (TOCTOU-safe reads)', () => {
  it('reads regular files and reports missing ones as undefined', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sg-read-'));
    await writeFile(join(dir, 'a.yml'), 'version: 1\n');
    expect(await readTextFile(join(dir, 'a.yml'), 100)).toBe('version: 1\n');
    expect(await readTextFile(join(dir, 'missing.yml'), 100)).toBeUndefined();
  });

  it('refuses directories, symbolic links and oversized files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sg-read-'));
    await writeFile(join(dir, 'big.sarif'), 'x'.repeat(101));
    await writeFile(join(dir, 'target.yml'), 'secret');
    await symlink(join(dir, 'target.yml'), join(dir, 'link.yml'));
    expect(await readTextFile(dir, 100)).toBeUndefined();
    expect(await readTextFile(join(dir, 'link.yml'), 100)).toBeUndefined();
    await expect(readTextFile(join(dir, 'big.sarif'), 100)).rejects.toBeInstanceOf(
      FileTooLargeError,
    );
  });
});
