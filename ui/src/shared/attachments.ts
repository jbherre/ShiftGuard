/**
 * Build attachments are listed with a self link like
 *   .../_apis/build/builds/{buildId}/{timelineId}/{recordId}/attachments/{type}/{name}
 * and downloaded by those ids. Parsed strictly: anything else is ignored.
 */
export interface AttachmentRef {
  timelineId: string;
  recordId: string;
  name: string;
}

const GUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const ATTACHMENT_PATH = new RegExp(`/builds/\\d+/(${GUID})/(${GUID})/attachments/[^/]+/([^/?#]+)$`);

export function parseAttachmentHref(href: string): AttachmentRef | undefined {
  let path: string;
  try {
    path = new URL(href).pathname;
  } catch {
    return undefined;
  }
  const match = ATTACHMENT_PATH.exec(path);
  if (match === null) return undefined;
  const [, timelineId, recordId, name] = match;
  if (timelineId === undefined || recordId === undefined || name === undefined) return undefined;
  try {
    return { timelineId, recordId, name: decodeURIComponent(name) };
  } catch {
    return undefined;
  }
}
