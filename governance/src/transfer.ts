// From one mode to the other: a file with the exceptions in force. The approvals do not travel,
// because whoever writes the file could invent them: each one is requested again.
import { exportSchema, type ExceptionExport } from '@shiftguard/core/governance';
import { findingKey, type FoundFinding } from './findings.js';
import type { RequestRecord, Snapshot } from './registry.js';

const MAX_BYTES = 5 * 1024 * 1024;

export function exportFile(snapshot: Snapshot, now: Date): ExceptionExport {
  const inForce = snapshot.records.filter(
    (r) => (r.phase === 'approved' || r.phase === 'expiring-soon') && !r.untrusted,
  );
  return {
    schemaVersion: 1,
    exportedAt: now.toISOString(),
    from: 'azure-devops',
    exceptions: inForce.slice(0, 1000).map((r: RequestRecord) => ({
      ...r.file,
      requester: r.pull.createdBy.name.slice(0, 320),
      approvals: r.request.approvals.map(({ stage, email, at }) => ({
        ...{ stage, by: email.slice(0, 320), at },
      })),
    })),
  };
}

export type ImportItem = ExceptionExport['exceptions'][number] & {
  /** The same finding in the reports of this project; without it nothing can be requested. */
  finding: FoundFinding | undefined;
};

export function readImport(
  text: string,
  findings: readonly FoundFinding[],
): ImportItem[] | undefined {
  if (text.length > MAX_BYTES) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  const file = exportSchema.safeParse(data);
  if (!file.success) return undefined;
  const byKey = new Map(findings.map((f) => [findingKey(f.target), f]));
  return file.data.exceptions.map((e) => ({ ...e, finding: byKey.get(findingKey(e.target)) }));
}
