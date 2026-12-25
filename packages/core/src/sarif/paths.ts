/**
 * Converts a SARIF artifact URI into a repository-relative POSIX path.
 * Returns undefined for anything that could escape the repository or is not a file
 * (absolute paths outside the base, `..` segments, other URI schemes).
 */
export function normalizeArtifactPath(
  uri: string | undefined,
  uriBaseId: string | undefined,
  baseIds: Readonly<Record<string, { uri?: string | undefined }>> | undefined,
): string | undefined {
  if (uri === undefined || uri.trim() === '' || uri.length > 1024) {
    return undefined;
  }

  let path = uri.trim();

  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) {
    if (!path.toLowerCase().startsWith('file:')) {
      return undefined;
    }
    path = stripBase(path, uriBaseId, baseIds);
    if (path.toLowerCase().startsWith('file:')) {
      return undefined; // absolute file URI outside the known base
    }
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return undefined;
  }

  decoded = decoded.replace(/\\/g, '/');
  if (decoded.startsWith('/')) {
    return undefined;
  }

  const segments = decoded.split('/').filter((s) => s !== '' && s !== '.');
  if (segments.length === 0 || segments.includes('..')) {
    return undefined;
  }
  // "./C:/x" only shows its drive once the dots are gone.
  if (/^[a-z]:$/i.test(segments[0] ?? '')) {
    return undefined;
  }
  if (segments.some((s) => s.includes('\0'))) {
    return undefined;
  }
  return segments.join('/');
}

function stripBase(
  uri: string,
  uriBaseId: string | undefined,
  baseIds: Readonly<Record<string, { uri?: string | undefined }>> | undefined,
): string {
  const candidates = [
    uriBaseId === undefined ? undefined : baseIds?.[uriBaseId]?.uri,
    ...Object.values(baseIds ?? {}).map((b) => b.uri),
  ].filter((b): b is string => typeof b === 'string' && b.toLowerCase().startsWith('file:'));

  for (const base of candidates) {
    const withSlash = base.endsWith('/') ? base : `${base}/`;
    if (uri.startsWith(withSlash)) {
      return uri.slice(withSlash.length);
    }
  }
  return uri;
}
