import { join } from 'node:path';
import type { ToolName } from '@shiftguard/core';

export interface ScanPaths {
  /** Repository root; scanners run here with target "." so SARIF paths are repo-relative. */
  sourceDir: string;
  /** Private working folder for this run. */
  workDir: string;
  /** Persistent cache (Trivy vulnerability DB). */
  cacheDir: string;
  /** Files shipped with the task (pinned rule sets), next to the bundle. */
  assetsDir: string;
  /** Private folder with only REPOSITORY_LINK, for scanners that read settings where they run. */
  isolatedDir: string;
}

/** Link to the repository inside isolatedDir. */
export const REPOSITORY_LINK = 'shiftguard-repository';

export interface ScannerCommand {
  args: string[];
  /** Where the scanner writes its SARIF. */
  sarifPath: string;
  /** Exit codes that still mean "scan completed". */
  okExitCodes: number[];
  /** A scanner that runs longer is stopped and counts as failed (fail-closed). */
  timeoutMinutes: number;
  /** Where it runs, when it is not the repository, and the folder its paths start with. */
  isolated?: { cwd: string; root: string };
}

const DEFAULT_TIMEOUT_MINUTES = 20;

/**
 * Command lines are argument arrays (never shell strings) and only contain values that
 * ShiftGuard controls: user input never reaches a scanner's command line.
 * Telemetry and update checks are disabled: a security scanner must not phone home.
 */
export interface ScanOptions {
  /** Repository-relative rule paths, already checked to stay inside the repository. */
  opengrepRules: readonly string[];
  /** With a registry of exceptions: the settings of the repository cannot silence anything. */
  ownSettingsOnly?: boolean;
}

/** Third-party and generated folders: never the project's own code. */
const OPENGREP_SKIP = ['node_modules', 'bower_components', 'vendor', '.venv', 'venv', 'dist'];

/** The rules of the repository run apart: one with the id of a built-in rule would replace it. */
export function buildCommands(
  tool: ToolName,
  paths: ScanPaths,
  options: ScanOptions,
): ScannerCommand[] {
  const first = buildCommand(tool, paths, options);
  if (tool !== 'opengrep' || options.opengrepRules.length === 0) return [first];
  const sarifPath = join(paths.workDir, 'opengrep-repository.sarif');
  // "./" keeps a local path like "p/python" from being read as a registry pack (which would
  // download rules from the internet).
  const rules = options.opengrepRules.map((rule) => `./${rule}`);
  return [first, { ...first, sarifPath, args: opengrepArgs(rules, sarifPath) }];
}

export function buildCommand(
  tool: ToolName,
  paths: ScanPaths,
  options: ScanOptions = { opengrepRules: [] },
): ScannerCommand {
  switch (tool) {
    case 'trivy': {
      const sarifPath = join(paths.workDir, 'trivy.sarif');
      return {
        sarifPath,
        okExitCodes: [0],
        timeoutMinutes: DEFAULT_TIMEOUT_MINUTES,
        args: [
          'fs',
          '--scanners',
          'vuln',
          '--format',
          'sarif',
          '--output',
          sarifPath,
          '--cache-dir',
          join(paths.cacheDir, 'trivy'),
          '--exit-code',
          '0',
          '--quiet',
          '--disable-telemetry',
          '--skip-version-check',
          // Empty: not the trivy.yaml nor the .trivyignore of the repository.
          ...(options.ownSettingsOnly === true ? ['--config', '', '--ignorefile', ''] : []),
          '.',
        ],
      };
    }
    case 'checkov': {
      const outDir = join(paths.workDir, 'checkov');
      return {
        sarifPath: join(outDir, 'results_sarif.sarif'),
        okExitCodes: [0],
        timeoutMinutes: DEFAULT_TIMEOUT_MINUTES,
        // Checkov merges the .checkov.yaml of the working folder and of the value after
        // "--directory", even when it is given another one: it runs elsewhere, with "=". The path
        // is absolute because Kubernetes findings would repeat a relative one.
        ...(options.ownSettingsOnly === true
          ? { isolated: { cwd: paths.isolatedDir, root: REPOSITORY_LINK } }
          : {}),
        args: [
          ...(options.ownSettingsOnly === true
            ? [`--directory=${join(paths.isolatedDir, REPOSITORY_LINK)}`]
            : ['--directory', '.']),
          '--framework',
          'terraform',
          'dockerfile',
          'kubernetes',
          'helm',
          'cloudformation',
          'bicep',
          'arm',
          '--output',
          'sarif',
          '--output-file-path',
          outDir,
          '--soft-fail',
          '--skip-download',
          '--quiet',
          '--compact',
        ],
      };
    }
    case 'gitleaks': {
      const sarifPath = join(paths.workDir, 'gitleaks.sarif');
      return {
        sarifPath,
        okExitCodes: [0],
        timeoutMinutes: 10,
        args: [
          'dir',
          '.',
          // Pinned rules shipped with the task. Without --config, Gitleaks would load
          // .gitleaks.toml from the repository, letting a commit allowlist its own secrets.
          '--config',
          join(paths.assetsDir, 'gitleaks.toml'),
          // Same for .gitleaksignore and inline "gitleaks:allow" comments: exceptions are
          // approved in shiftguard.yml, not in the code under review.
          '--gitleaks-ignore-path',
          paths.workDir,
          '--ignore-gitleaks-allow',
          // The secret never reaches the SARIF, the logs or the ShiftGuard tab.
          '--redact=100',
          '--report-format',
          'sarif',
          '--report-path',
          sarifPath,
          '--max-target-megabytes',
          '10',
          '--exit-code',
          '0',
          '--no-banner',
          '--log-level',
          'warn',
        ],
      };
    }
    case 'opengrep': {
      const sarifPath = join(paths.workDir, 'opengrep.sarif');
      return {
        sarifPath,
        okExitCodes: [0],
        timeoutMinutes: DEFAULT_TIMEOUT_MINUTES,
        args: opengrepArgs([join(paths.assetsDir, 'opengrep')], sarifPath),
      };
    }
  }
}

const opengrepArgs = (rules: readonly string[], sarifPath: string): string[] => [
  'scan',
  ...rules.flatMap((rule) => ['--config', rule]),
  // Keep the rule ids from the rule files ("sg-py-sql-injection"), not path-prefixed.
  '--no-rewrite-rule-ids',
  // A commit must not silence findings in the code under review: inline "nosem"
  // comments and .semgrepignore files are ignored. Exceptions go in shiftguard.yml.
  '--disable-nosem',
  '--x-ignore-semgrepignore-files',
  ...OPENGREP_SKIP.flatMap((dir) => ['--exclude', dir]),
  '--max-target-bytes',
  '1000000',
  '--timeout',
  '30',
  '--sarif-output',
  sarifPath,
  '--quiet',
  '.',
];
