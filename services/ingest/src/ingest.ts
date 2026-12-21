// Ingestion of one uploaded report. Pure orchestration over ports, so it is unit-tested
// without AWS; handler.ts wires the real S3, DynamoDB and Security Hub clients.
import type { AwsSecurityFinding } from '@aws-sdk/client-securityhub';
import {
  MAX_REPORT_BYTES,
  parseReport,
  ReportFormatError,
  type Report,
} from '@shiftguard/core/report-schema';
import { findingId, toAsff, toStored, type AsffContext, type StoredFinding } from './asff.js';
import { parseReportKey, type ReportKey } from './key.js';

export interface ScanRecord {
  pipeline: string;
  buildId: number;
  generatedAt: string;
  objectKey: string;
  gate: Report['gate']['status'];
  threshold: Report['gate']['threshold'];
  blocking: number;
  bySeverity: Report['summary']['bySeverity'];
  tools: string[];
  source?: Report['source'];
}

/** Latest state of a pipeline, so the portal lists them without reading every scan. */
export interface PipelineRecord extends ScanRecord {
  active: number;
  suppressed: number;
  updatedAt: string;
}

export interface FailedImport {
  id: string;
  code: string;
  message: string;
}

export interface Ports {
  /** The object body; must refuse anything larger than maxBytes without reading it all. */
  readObject: (bucket: string, key: string, maxBytes: number) => Promise<string>;
  latestBuildId: (pipeline: string) => Promise<number | undefined>;
  putScan: (scan: ScanRecord) => Promise<void>;
  listFindings: (pipeline: string) => Promise<StoredFinding[]>;
  putPipeline: (record: PipelineRecord) => Promise<void>;
  putFindings: (findings: StoredFinding[]) => Promise<void>;
  /** BatchImportFindings, at most 100 per call. */
  importFindings: (findings: AwsSecurityFinding[]) => Promise<FailedImport[]>;
  /** BatchUpdateFindings, at most 100 per call. */
  setWorkflow: (
    ids: string[],
    status: 'SUPPRESSED' | 'NEW',
    note: string | undefined,
  ) => Promise<FailedImport[]>;
  sleep: (ms: number) => Promise<void>;
  log: (message: string, fields?: Record<string, unknown>) => void;
}

export type IngestResult =
  | { kind: 'skipped'; reason: string }
  | {
      kind: 'ingested';
      pipeline: string;
      buildId: number;
      active: number;
      suppressed: number;
      fixed: number;
      imported: number;
    };

const BATCH = 100;
const NOT_FOUND_DELAYS_MS = [2000, 4000, 8000, 16_000];

export class IngestError extends Error {}

export async function ingestReport(
  ports: Ports,
  ctx: AsffContext,
  bucket: string,
  objectKey: string,
  now: () => string = () => new Date().toISOString(),
): Promise<IngestResult> {
  const key = parseReportKey(objectKey);
  if (key === undefined) {
    return skip(
      ports,
      'object key does not match reports/<org>/<project>/<definition>/<build>/shiftguard-report.json',
      objectKey,
    );
  }

  let report: Report;
  try {
    report = parseReport(await ports.readObject(bucket, objectKey, MAX_REPORT_BYTES));
  } catch (error) {
    // An invalid report never becomes valid: retrying would only fill the failure queue.
    if (error instanceof ReportFormatError)
      return skip(ports, `invalid report: ${error.message}`, objectKey);
    throw error;
  }

  // Pull request reports may be gated on new findings only and do not describe the branch:
  // they would archive findings that are still on it.
  if (report.comparison !== undefined) {
    return skip(ports, 'pull request report (has a comparison with its target branch)', objectKey);
  }

  const latest = await ports.latestBuildId(key.pipeline);
  const scan = scanRecord(key, report, objectKey);
  await ports.putScan(scan);
  if (latest !== undefined && key.buildId < latest) {
    return skip(ports, `older than build ${String(latest)}, already ingested`, objectKey);
  }

  const seenAt = now();
  const previous = new Map((await ports.listFindings(key.pipeline)).map((f) => [f.fingerprint, f]));
  const current = new Map<string, StoredFinding>();
  for (const finding of report.findings) {
    current.set(
      finding.fingerprint,
      toStored(finding, key, seenAt, previous.get(finding.fingerprint)),
    );
  }
  const fixed: StoredFinding[] = [];
  for (const [fingerprint, before] of previous) {
    if (!current.has(fingerprint) && before.status !== 'fixed') {
      fixed.push({ ...before, status: 'fixed', fixedAt: seenAt, lastBuildId: key.buildId });
    }
  }

  const records = [...current.values(), ...fixed].map((f) => toAsff(f, ctx, seenAt));
  const failures: FailedImport[] = [];
  for (const batch of chunks(records, BATCH)) failures.push(...(await ports.importFindings(batch)));

  // Workflow is the customer's field: set only on transitions, so analysts' changes stay.
  const suppress = new Map<string, string[]>();
  const reopen: string[] = [];
  for (const f of current.values()) {
    const before = previous.get(f.fingerprint);
    const id = findingId(f.pipeline, f.fingerprint);
    if (
      f.status === 'suppressed' &&
      (before?.status !== 'suppressed' || before.suppressionNote !== f.suppressionNote)
    ) {
      const note = f.suppressionNote ?? 'Suppressed by a ShiftGuard exception';
      suppress.set(note, [...(suppress.get(note) ?? []), id]);
    } else if (f.status === 'active' && before?.status === 'suppressed') {
      reopen.push(id);
    }
  }
  for (const [note, ids] of suppress) {
    for (const batch of chunks(ids, BATCH))
      failures.push(...(await setWorkflow(ports, batch, 'SUPPRESSED', note)));
  }
  for (const batch of chunks(reopen, BATCH)) {
    failures.push(
      ...(await setWorkflow(ports, batch, 'NEW', 'ShiftGuard exception expired or removed')),
    );
  }

  if (failures.length > 0) {
    ports.log('security hub rejected findings', {
      count: failures.length,
      sample: failures.slice(0, 5),
    });
    // The finding state is not stored yet, so the retry sends the same transitions again.
    throw new IngestError(`Security Hub rejected ${String(failures.length)} finding update(s)`);
  }

  // Last on purpose: transitions (fixed, suppressed, reopened) are computed against the stored
  // state, so it may only advance once Security Hub accepted them. A retry then repeats them.
  await ports.putFindings([...current.values(), ...fixed]);
  const active = [...current.values()].filter((f) => f.status === 'active').length;
  const suppressed = current.size - active;
  await ports.putPipeline({ ...scan, active, suppressed, updatedAt: seenAt });

  const result: IngestResult = {
    kind: 'ingested',
    pipeline: key.pipeline,
    buildId: key.buildId,
    active,
    suppressed,
    fixed: fixed.length,
    imported: records.length,
  };
  ports.log('report ingested', { ...result });
  return result;
}

/**
 * Security Hub accepts an import a few seconds before the finding can be updated: until then
 * BatchUpdateFindings answers FindingNotFound. Only those are retried here.
 */
async function setWorkflow(
  ports: Ports,
  ids: string[],
  status: 'SUPPRESSED' | 'NEW',
  note: string,
): Promise<FailedImport[]> {
  const rejected: FailedImport[] = [];
  let pending = ids;
  for (const delay of [...NOT_FOUND_DELAYS_MS, undefined]) {
    const failures = await ports.setWorkflow(pending, status, note);
    const notFound = failures.filter((f) => f.code === 'FindingNotFound');
    rejected.push(...failures.filter((f) => f.code !== 'FindingNotFound'));
    if (notFound.length === 0) return rejected;
    if (delay === undefined) return [...rejected, ...notFound];
    pending = notFound.map((f) => f.id);
    await ports.sleep(delay);
  }
  return rejected;
}

function scanRecord(key: ReportKey, report: Report, objectKey: string): ScanRecord {
  return {
    pipeline: key.pipeline,
    buildId: key.buildId,
    generatedAt: report.generatedAt,
    objectKey,
    gate: report.gate.status,
    threshold: report.gate.threshold,
    blocking: report.gate.blocking,
    bySeverity: report.summary.bySeverity,
    tools: report.tools.filter((t) => t.status !== 'skipped').map((t) => t.name),
    ...(report.source === undefined ? {} : { source: report.source }),
  };
}

function skip(ports: Ports, reason: string, objectKey: string): IngestResult {
  ports.log('report skipped', { reason, objectKey });
  return { kind: 'skipped', reason };
}

export function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
