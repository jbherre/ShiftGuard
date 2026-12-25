import type { GovernanceMode } from '../governance/registry.js';
import type { ExceptionEvaluation } from '../exceptions/evaluate.js';
import type { Comparison } from '../policy/baseline.js';
import type { Finding } from '../model/finding.js';
import type { EffectivePolicy } from '../policy/effective.js';
import type { GateScope, GateStatus, Summary } from '../policy/gate.js';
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

/** What was scanned, for consumers that only see the report (the AWS portal). */
export interface ReportSource {
  repository?: string;
  /** Where the repository is, to link to its code. Missing for the other kinds. */
  provider?: 'azure-repos' | 'github';
  branch?: string;
  commit?: string;
  /** Pipeline (build definition) name. */
  pipeline?: string;
}

/**
 * What the pipeline task publishes and the Azure DevOps tab reads.
 * Self-contained so the UI never has to parse SARIF.
 */
export interface ScanReport {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  generatedAt: string;
  /** Missing in reports older than 1.6. */
  source?: ReportSource;
  gate: {
    status: GateStatus;
    threshold: FailThreshold;
    blocking: number;
    /** Missing in reports older than 1.3: means "all". */
    scope?: GateScope;
  };
  /** Pull request builds with a baseline report from the target branch. */
  comparison?: Comparison;
  policy: {
    tools: string[];
    toolSelection: EffectivePolicy['toolSelection'];
    failOnSeverity: FailThreshold;
    exclude: string[];
    sources: EffectivePolicy['sources'];
    configFile: string | null;
    /** Where the exceptions came from. Missing without a registry; `file` is of reports older than 1.8. */
    governance?: GovernanceMode | 'file';
  };
  summary: Summary & { excluded: number };
  tools: ToolRun[];
  findings: Finding[];
  exceptions: ExceptionEvaluation[];
  warnings: string[];
}
