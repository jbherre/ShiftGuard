/**
 * Pure decisions of the update bot: which release to take, how strong its verification is,
 * and whether the resulting PR may merge without a human. No I/O here.
 */

export type Version = readonly [number, number, number];
export type Bump = 'none' | 'patch' | 'minor' | 'major' | 'downgrade';
export type VerificationKind = 'sigstore-bundle' | 'cosign-cert' | 'checksums' | 'github-digest';

/**
 * Days a release must be public before the bot takes it. Compromised releases are usually
 * found and pulled within days; weaker verification waits longer.
 */
export const COOLDOWN_DAYS: Readonly<Record<VerificationKind, number>> = {
  'sigstore-bundle': 3,
  'cosign-cert': 3,
  checksums: 7,
  'github-digest': 14,
};

export function parseVersion(text: string): Version | undefined {
  const match = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(text);
  if (match === null) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareVersions(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function bumpKind(from: string, to: string): Bump {
  const a = parseVersion(from);
  const b = parseVersion(to);
  if (a === undefined || b === undefined) return 'major';
  const order = compareVersions(a, b);
  if (order === 0) return 'none';
  if (order > 0) return 'downgrade';
  if (a[0] !== b[0]) return 'major';
  return a[1] !== b[1] ? 'minor' : 'patch';
}

/** Replaces {name} placeholders; unknown names are an error (no silent empty strings). */
export function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`Unknown placeholder {${name}} in "${template}"`);
    return value;
  });
}

export interface ReleaseInfo {
  tag: string;
  publishedAt: string;
  draft: boolean;
  prerelease: boolean;
}

export interface ReleaseCandidate {
  version: string;
  tag: string;
  publishedAt: string;
}

export interface ReleaseChoice {
  /** Newest stable release past its cooldown and newer than the pinned one. */
  take?: ReleaseCandidate;
  /** Every release past its cooldown, newest first (take is the first one). */
  ready: ReleaseCandidate[];
  /** A newer release that is still in cooldown (reported, not taken). */
  waiting?: { version: string; readyOn: string };
}

export function chooseRelease(
  releases: readonly ReleaseInfo[],
  options: { tagTemplate: string; current: string; cooldownDays: number; now: Date },
): ReleaseChoice {
  const current = parseVersion(options.current);
  if (current === undefined) throw new Error(`Pinned version "${options.current}" is not x.y.z`);
  const [prefix = '', suffix = ''] = options.tagTemplate.split('{version}');
  const cooldownMs = options.cooldownDays * 86_400_000;

  const candidates = releases
    .filter((r) => !r.draft && !r.prerelease && r.tag.startsWith(prefix) && r.tag.endsWith(suffix))
    .map((r) => {
      const text = r.tag.slice(prefix.length, r.tag.length - suffix.length);
      return { release: r, text, version: parseVersion(text) };
    })
    .filter(
      (c): c is typeof c & { version: Version } =>
        c.version !== undefined && compareVersions(c.version, current) > 0,
    )
    .sort((a, b) => compareVersions(b.version, a.version));

  const choice: ReleaseChoice = { ready: [] };
  for (const c of candidates) {
    const published = Date.parse(c.release.publishedAt);
    if (Number.isNaN(published)) continue;
    const readyAt = published + cooldownMs;
    if (readyAt <= options.now.getTime()) {
      const ready = { version: c.text, tag: c.release.tag, publishedAt: c.release.publishedAt };
      choice.take ??= ready;
      choice.ready.push(ready);
      continue;
    }
    if (choice.take !== undefined) continue;
    choice.waiting ??= {
      version: c.text,
      readyOn: new Date(readyAt).toISOString().slice(0, 10),
    };
  }
  return choice;
}

/** "<sha256>  <file>" lines, as produced by sha256sum / goreleaser. */
export function parseChecksums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = /^([a-f0-9]{64})\s+\*?(\S+)\s*$/.exec(line.trim());
    if (match?.[1] !== undefined && match[2] !== undefined) sums.set(match[2], match[1]);
  }
  return sums;
}

export interface Health {
  archived: boolean;
  /** SPDX id GitHub reports now. */
  license: string | null;
  /** SPDX id recorded when the tool was approved. */
  expectedLicense: string;
}

export function healthProblems(name: string, health: Health): string[] {
  const problems: string[] = [];
  if (health.archived) {
    problems.push(`${name}: the upstream repository is archived (no more security fixes)`);
  }
  if (health.license !== health.expectedLicense) {
    problems.push(
      `${name}: license changed from ${health.expectedLicense} to ${health.license ?? 'unknown'}`,
    );
  }
  return problems;
}

export interface MergeInput {
  bump: Bump;
  verification: VerificationKind;
  verified: boolean;
  healthProblems: readonly string[];
  contractPassed: boolean;
}

export interface MergeDecision {
  autoMerge: boolean;
  /** Why a human must look (empty when autoMerge is true). */
  reasons: string[];
}

/**
 * The PR merges on its own only when every guarantee holds; anything unusual goes to a
 * human. Required CI checks still have to pass before GitHub merges it.
 */
export function decideMerge(input: MergeInput): MergeDecision {
  const reasons: string[] = [];
  if (!input.verified) reasons.push('the download did not pass verification');
  if (input.bump === 'major') reasons.push('major version: may change output or flags');
  if (input.bump === 'downgrade') reasons.push('the new version is older than the pinned one');
  if (!input.contractPassed) {
    reasons.push('the demo contract test failed with the new version');
  }
  reasons.push(...input.healthProblems);
  return { autoMerge: reasons.length === 0, reasons };
}

/** Git blob id of a file's content (what `git hash-object` prints). */
export function gitBlobSha(content: Buffer, sha1: (data: Buffer) => string): string {
  return sha1(Buffer.concat([Buffer.from(`blob ${String(content.length)}\0`), content]));
}
