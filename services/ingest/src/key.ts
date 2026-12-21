/**
 * Where a report sits in the bucket:
 *   reports/<organization>/<project>/<definitionId>/<buildId>/shiftguard-report.json
 * The pipeline role may only write under its own reports/<organization>/<project>/ prefix, so
 * those two parts are trusted; the ids come from the pipeline that uploaded it.
 */
export interface ReportKey {
  organization: string;
  project: string;
  definitionId: number;
  buildId: number;
  /** organization/project/definitionId: one pipeline. */
  pipeline: string;
}

// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const SEGMENT = /^[^/\u0000-\u001f]{1,100}$/;
const KEY = /^reports\/([^/]+)\/([^/]+)\/(\d{1,10})\/(\d{1,12})\/shiftguard-report\.json$/;

/** S3 event keys are URL-encoded, with "+" for spaces. */
export function decodeS3Key(raw: string): string {
  return decodeURIComponent(raw.replace(/\+/g, ' '));
}

export function parseReportKey(key: string): ReportKey | undefined {
  const match = KEY.exec(key);
  if (match === null) return undefined;
  const [, organization, project, definition, build] = match;
  if (
    organization === undefined ||
    project === undefined ||
    definition === undefined ||
    build === undefined ||
    !SEGMENT.test(organization) ||
    !SEGMENT.test(project)
  ) {
    return undefined;
  }
  const definitionId = Number(definition);
  const buildId = Number(build);
  if (!Number.isSafeInteger(definitionId) || !Number.isSafeInteger(buildId)) return undefined;
  return {
    organization,
    project,
    definitionId,
    buildId,
    pipeline: `${organization}/${project}/${String(definitionId)}`,
  };
}
