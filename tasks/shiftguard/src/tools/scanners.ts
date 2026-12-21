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
}

export interface ScannerCommand {
  args: string[];
  /** Where the scanner writes its SARIF. */
  sarifPath: string;
  /** Exit codes that still mean "scan completed". */
  okExitCodes: number[];
  /** A scanner that runs longer is stopped and counts as failed (fail-closed). */
  timeoutMinutes: number;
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
}

/** Third-party and generated folders: never the project's own code. */
const OPENGREP_SKIP = ['node_modules', 'bower_components', 'vendor', '.venv', 'venv', 'dist'];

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
        args: [
          '--directory',
          '.',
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
        args: [
          'scan',
          '--config',
          join(paths.assetsDir, 'opengrep'),
          // "./" keeps a local path like "p/python" from being read as a registry pack
          // (which would download rules from the internet).
          ...options.opengrepRules.flatMap((rule) => ['--config', `./${rule}`]),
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
        ],
      };
    }
  }
}
