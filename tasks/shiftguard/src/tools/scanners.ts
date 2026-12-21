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
export function buildCommand(tool: ToolName, paths: ScanPaths): ScannerCommand {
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
  }
}
