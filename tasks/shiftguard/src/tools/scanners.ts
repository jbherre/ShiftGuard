import { join } from 'node:path';
import type { ToolName } from '@shiftguard/core';

export interface ScanPaths {
  /** Repository root; scanners run here with target "." so SARIF paths are repo-relative. */
  sourceDir: string;
  /** Private working folder for this run. */
  workDir: string;
  /** Persistent cache (Trivy vulnerability DB). */
  cacheDir: string;
}

export interface ScannerCommand {
  args: string[];
  /** Where the scanner writes its SARIF. */
  sarifPath: string;
  /** Exit codes that still mean "scan completed". */
  okExitCodes: number[];
}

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
  }
}
