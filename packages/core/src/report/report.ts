import type { ExceptionEvaluation } from '../exceptions/evaluate.js';
import type { Finding } from '../model/finding.js';
import type { EffectivePolicy } from '../policy/effective.js';
import type { GateStatus, Summary } from '../policy/gate.js';
import type { FailThreshold } from '../severity/severity.js';

export const REPORT_SCHEMA_VERSION = 1;
export const REPORT_ATTACHMENT_TYPE = 'shiftguard-report';
export const SARIF_ATTACHMENT_TYPE = 'shiftguard-sarif';

export interface ToolRun {
  name: string;
  version?: string;
  /** skipped: auto mode found nothing for the tool to scan. */
  status: 'succeeded' | 'failed' | 'skipped';
  durationMs: number;
  findings: number;
  error?: string;
  /** Why the tool was skipped, or the file that made it applicable. */
  reason?: string;
}

/**
 * What the pipeline task publishes and the Azure DevOps tab reads.
 * Self-contained so the UI never has to parse SARIF.
 */
export interface ScanReport {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  generatedAt: string;
  gate: { status: GateStatus; threshold: FailThreshold; blocking: number };
  policy: {
    tools: string[];
    toolSelection: EffectivePolicy['toolSelection'];
    failOnSeverity: FailThreshold;
    exclude: string[];
    sources: EffectivePolicy['sources'];
    configFile: string | null;
  };
  summary: Summary & { excluded: number };
  tools: ToolRun[];
  findings: Finding[];
  exceptions: ExceptionEvaluation[];
  warnings: string[];
}
