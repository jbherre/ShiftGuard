import type { Severity } from '../severity/severity.js';

/** Scanners supported by this version of ShiftGuard. */
export const TOOLS = ['trivy', 'checkov', 'gitleaks', 'opengrep'] as const;
export type ToolName = (typeof TOOLS)[number];

export const EXCEPTION_TYPES = [
  'false-positive',
  'remediation-pending',
  'risk-acceptance',
] as const;
export type ExceptionType = (typeof EXCEPTION_TYPES)[number];

/** How the severity of a finding was decided (shown in the UI for transparency). */
export type SeveritySource = 'override' | 'tool-tag' | 'score' | 'builtin-map' | 'level';

export interface PackageInfo {
  name: string;
  installedVersion?: string;
  fixedVersion?: string;
}

export interface Suppression {
  exceptionId?: string;
  type: ExceptionType;
  reason: string;
  approvedBy: string[];
  expires: string;
  ticket?: string;
}

/** Tool-agnostic finding: every scanner result is normalized to this shape. */
export interface Finding {
  /** Stable id across runs (survives line moves). 32 hex chars. */
  fingerprint: string;
  tool: string;
  toolVersion?: string;
  ruleId: string;
  title: string;
  message: string;
  description?: string;
  severity: Severity;
  severitySource: SeveritySource;
  score?: number;
  file?: string;
  startLine?: number;
  endLine?: number;
  helpUri?: string;
  cve?: string;
  /** CWE ids from the rule's tags, e.g. ["CWE-89"] (Opengrep rules carry them). */
  cwe?: string[];
  package?: PackageInfo;
  suppression?: Suppression;
  /**
   * Pull requests with a baseline only: true when the target branch did not have this finding
   * (same fingerprint) in its latest ShiftGuard report.
   */
  introduced?: boolean;
}
