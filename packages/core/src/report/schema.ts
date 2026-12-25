import { z } from 'zod';

/**
 * Schema of shiftguard-report.json as read back by consumers (the run tab, the project hub and
 * the AWS ingest Lambda). They treat it as untrusted input: any pipeline in the project can
 * upload an attachment of this type, or a report to the S3 prefix. It is validated before rendering, text is rendered by
 * React (escaped) and links are only followed when they are https.
 */
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];

const text = (max: number) => z.string().max(max);
const severity = z.enum(SEVERITIES);

const suppressionSchema = z.object({
  exceptionId: text(64).optional(),
  type: z.enum(['false-positive', 'remediation-pending', 'risk-acceptance']),
  reason: text(2000),
  approvedBy: z.array(text(200)).max(10),
  expires: text(10),
  ticket: text(2048).optional(),
});

const findingSchema = z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{32}$/),
  tool: text(50),
  toolVersion: text(50).optional(),
  ruleId: text(200),
  title: text(300),
  message: text(4000),
  description: text(2000).optional(),
  severity,
  severitySource: text(30),
  score: z.number().min(0).max(10).optional(),
  file: text(1024).optional(),
  startLine: z.number().int().nonnegative().optional(),
  endLine: z.number().int().nonnegative().optional(),
  helpUri: text(2048).optional(),
  cve: text(100).optional(),
  cwe: z
    .array(z.string().regex(/^CWE-\d{1,5}$/))
    .max(5)
    .optional(),
  package: z
    .object({
      name: text(300),
      installedVersion: text(200).optional(),
      fixedVersion: text(500).optional(),
    })
    .optional(),
  suppression: suppressionSchema.optional(),
  introduced: z.boolean().optional(),
});

const countsBySeverity = z.object({
  critical: z.number(),
  high: z.number(),
  medium: z.number(),
  low: z.number(),
  info: z.number(),
});

export const reportSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: text(40),
  /** What was scanned. Missing in reports older than 1.6. */
  source: z
    .object({
      repository: text(250).optional(),
      provider: z.enum(['azure-repos', 'github']).optional(),
      branch: text(250).optional(),
      commit: z
        .string()
        .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
        .optional(),
      pipeline: text(260).optional(),
    })
    .optional(),
  gate: z.object({
    status: z.enum(['passed', 'passed-with-issues', 'failed']),
    threshold: z.enum(['critical', 'high', 'medium', 'none']),
    blocking: z.number().int().nonnegative(),
    scope: z.enum(['all', 'new']).optional(),
  }),
  comparison: z
    .object({
      baseline: z.object({
        buildId: z.number().int().nonnegative(),
        branch: text(250),
        generatedAt: text(40),
      }),
      new: z.number().int().nonnegative(),
      newBlocking: z.number().int().nonnegative(),
      fixed: z.number().int().nonnegative(),
    })
    .optional(),
  policy: z.object({
    tools: z.array(text(50)).max(50),
    toolSelection: z.enum(['auto', 'explicit']).optional(),
    failOnSeverity: z.enum(['critical', 'high', 'medium', 'none']),
    exclude: z.array(text(1024)).max(500),
    sources: z.record(z.string(), text(20)),
    configFile: text(1024).nullable(),
    /** Where the exceptions came from. Missing in reports older than 1.6. */
    /** Absent without a registry. `file` is of reports older than 1.8. */
    governance: z.enum(['file', 'azure-devops', 'aws']).optional(),
  }),
  summary: z.object({
    total: z.number(),
    active: z.number(),
    suppressed: z.number(),
    blocking: z.number(),
    excluded: z.number(),
    bySeverity: countsBySeverity,
    byTool: z.record(z.string(), z.number()),
  }),
  tools: z
    .array(
      z.object({
        name: text(50),
        version: text(50).optional(),
        status: z.enum(['succeeded', 'failed', 'skipped']),
        durationMs: z.number(),
        findings: z.number(),
        error: text(4000).optional(),
        reason: text(1024).optional(),
      }),
    )
    .max(50),
  findings: z.array(findingSchema).max(100_000),
  exceptions: z
    .array(
      z.object({
        index: z.number(),
        id: text(64).optional(),
        status: z.enum(['active', 'expiring-soon', 'expired', 'rejected', 'unused']),
        daysLeft: z.number(),
        suppressed: z.array(z.string()),
        problems: z.array(text(2000)),
      }),
    )
    .max(500),
  warnings: z.array(text(4000)).max(1000),
});

export type Report = z.infer<typeof reportSchema>;
export type ReportFinding = Report['findings'][number];

/** 20 MB: far above a real report, low enough to keep a malicious attachment from freezing the tab. */
export const MAX_REPORT_BYTES = 20 * 1024 * 1024;

export class ReportFormatError extends Error {}

export function parseReport(raw: ArrayBuffer | string): Report {
  const size = typeof raw === 'string' ? raw.length : raw.byteLength;
  if (size > MAX_REPORT_BYTES) {
    throw new ReportFormatError(`The report is larger than ${String(MAX_REPORT_BYTES)} bytes`);
  }
  const json = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new ReportFormatError('The report is not valid JSON');
  }
  const result = reportSchema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue?.path.join('.') ?? '';
    throw new ReportFormatError(
      `The report does not match the expected format (${where}: ${issue?.message ?? ''})`,
    );
  }
  return result.data;
}

/** Only https links are rendered as links; anything else is shown as plain text. */
export function safeHttpsUrl(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}
