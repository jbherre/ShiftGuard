/** Edits to tools.lock.json and the rules README, as pure functions over their content. */

export interface PinnedPlatform {
  url: string;
  sha256: string;
  [extra: string]: unknown;
}

export interface LockFile {
  tools: Record<string, { version: string; platforms: Record<string, PinnedPlatform> }>;
  [extra: string]: unknown;
}

/**
 * New version and per-platform url/sha256. Every other field (archive, binary, minGlibc)
 * is kept: a change in how the tool is packaged must be reviewed by a human.
 */
export function applyUpdate(
  lock: LockFile,
  tool: string,
  version: string,
  platforms: Readonly<Record<string, { url: string; sha256: string }>>,
): LockFile {
  const current = lock.tools[tool];
  if (current === undefined) throw new Error(`${tool} is not in tools.lock.json`);
  const missing = Object.keys(current.platforms).filter((p) => platforms[p] === undefined);
  if (missing.length > 0) {
    throw new Error(`${tool} ${version}: no verified download for ${missing.join(', ')}`);
  }
  const next: Record<string, PinnedPlatform> = {};
  for (const [key, entry] of Object.entries(current.platforms)) {
    const update = platforms[key];
    if (update === undefined) continue;
    next[key] = { ...entry, url: update.url, sha256: update.sha256 };
  }
  return { ...lock, tools: { ...lock.tools, [tool]: { version, platforms: next } } };
}

/** Updates the `gitleaks.toml` row of tasks/shiftguard/rules/README.md (version, links, blob). */
export function updateGitleaksRulesRow(readme: string, version: string, blobSha: string): string {
  const lines = readme.split('\n');
  const index = lines.findIndex((l) => l.startsWith('| `gitleaks.toml`'));
  if (index === -1) throw new Error('rules/README.md has no gitleaks.toml row');
  const row = lines[index] ?? '';
  lines[index] = row
    .replace(/\/v\d+\.\d+\.\d+\//g, `/v${version}/`)
    .replace(/\|\s*v\d+\.\d+\.\d+\s*\|/, `| v${version} |`)
    .replace(/`[a-f0-9]{40}`/, `\`${blobSha}\``);
  return lines.join('\n');
}
