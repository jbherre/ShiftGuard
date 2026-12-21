import { getClient } from 'azure-devops-extension-api';
import { BuildRestClient, type Attachment } from 'azure-devops-extension-api/Build';
import { parseAttachmentHref } from '../shared/attachments.js';
import { parseReport, type Report } from '../shared/report.js';

export const REPORT_ATTACHMENT_TYPE = 'shiftguard-report';
/** A run with more ShiftGuard steps than this is unusual; the cap bounds the work. */
const MAX_REPORTS = 10;

export interface LoadedReport {
  recordId: string;
  report: Report;
}

export interface LoadResult {
  reports: LoadedReport[];
  errors: string[];
}

/**
 * Reads the ShiftGuard report(s) of a run with the signed-in user's own session
 * (scope vso.build): the extension holds no token of its own.
 */
export async function loadReports(project: string, buildId: number): Promise<LoadResult> {
  const client = getClient(BuildRestClient);
  const attachments: Attachment[] = await client.getAttachments(
    project,
    buildId,
    REPORT_ATTACHMENT_TYPE,
  );
  const reports: LoadedReport[] = [];
  const errors: string[] = [];

  for (const attachment of attachments.slice(0, MAX_REPORTS)) {
    const links = attachment._links as { self?: { href?: string } } | undefined;
    const ref = parseAttachmentHref(links?.self?.href ?? '');
    if (ref === undefined) {
      errors.push(`Skipped an attachment with an unexpected link (${attachment.name})`);
      continue;
    }
    try {
      const raw = await client.getAttachment(
        project,
        buildId,
        ref.timelineId,
        ref.recordId,
        REPORT_ATTACHMENT_TYPE,
        ref.name,
      );
      reports.push({ recordId: ref.recordId, report: parseReport(raw) });
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return { reports, errors };
}
