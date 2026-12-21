// Version comparison for upgrade advice. Scanners report versions of many ecosystems (npm, PyPI,
// Go, Debian, Alpine), so this is a tolerant order, not a strict semver parser.

/** Letters that mean "before the release". Anything else after a number means "after it". */
const PRERELEASE = /^(?:a|alpha|b|beta|c|rc|pre|preview|dev|next|canary|snapshot|m|milestone)$/;

type Token = number | string;

function tokens(version: string): Token[] {
  // Debian and RPM epochs ("1:2.3") come first in the order; build metadata is ignored.
  const clean = version.trim().toLowerCase().replace(/^v/, '').split('+')[0] ?? '';
  return (clean.match(/\d+|[a-z]+/g) ?? []).map((t) => (/^\d/.test(t) ? Number(t) : t));
}

/** What a missing part is worth against `other`: 1.0 is 1.0.0, but 1.0-beta is before 1.0. */
function againstNothing(other: Token): number {
  if (typeof other === 'number') return other === 0 ? 0 : 1;
  return PRERELEASE.test(other) ? -1 : 1;
}

/** Negative when `a` is older than `b`, positive when it is newer. */
export function compareVersions(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const m = x[i];
    const n = y[i];
    let order: number;
    if (m === undefined) order = n === undefined ? 0 : -againstNothing(n);
    else if (n === undefined) order = againstNothing(m);
    else if (typeof m === 'number' && typeof n === 'number') order = m - n;
    else if (typeof m === 'string' && typeof n === 'string') {
      order = Number(PRERELEASE.test(n)) - Number(PRERELEASE.test(m)) || m.localeCompare(n);
    } else {
      // A number against letters: 1.0.1 is newer than 1.0-rc and older than 1.0p1 never happens
      // in one ecosystem, so the number wins.
      order = typeof m === 'number' ? 1 : -1;
    }
    if (order !== 0) return order;
  }
  return 0;
}

export function isPrerelease(version: string): boolean {
  return tokens(version).some((t) => typeof t === 'string' && PRERELEASE.test(t));
}

const release = (version: string) =>
  tokens(version)
    .slice(0, 2)
    .map((t) => String(t))
    .join('.');

/** Scanners list one fixed version per maintained branch: "2.2.28, 3.2.13, 4.0.4". */
export function parseFixedVersions(list: string | undefined): string[] {
  return [
    ...new Set(
      (list ?? '')
        .split(',')
        .map((v) => v.trim())
        .filter((v) => v !== ''),
    ),
  ].sort(compareVersions);
}

/** Whether installing `version` fixes a finding corrected in `fixed` (sorted). */
export function isFixedIn(version: string, fixed: readonly string[]): boolean {
  const highest = fixed.at(-1);
  if (highest === undefined) return false;
  if (compareVersions(version, highest) >= 0) return true;
  // Below the highest one, only a fix published for the same branch counts.
  return fixed.some((f) => release(f) === release(version) && compareVersions(version, f) >= 0);
}

/** Fixed versions above the installed one, nearest first. Never proposes a downgrade. */
export function upgradesFrom(
  installed: string | undefined,
  fixedVersion: string | undefined,
): string[] {
  const all = parseFixedVersions(fixedVersion);
  return installed === undefined ? all : all.filter((v) => compareVersions(v, installed) > 0);
}
