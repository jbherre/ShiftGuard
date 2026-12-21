/**
 * ShiftGuard scanner update bot (run with Node's type stripping: node packages/updater/src/cli.ts).
 *
 *   update --tool <name> --out <summary.json>   find, download, verify and pin a newer release
 *   contract --temp <dir>                       check the demo contract on a task run's report
 *   decide --summary <file> --contract <passed|failed> --body <pr.md>
 *                                               write the PR body and print the merge decision
 *   health --out <file.md>                      archived repos / license changes (exit 1 if any)
 *
 * Network access is limited to api.github.com, github.com release downloads and
 * raw.githubusercontent.com. Nothing here pushes, merges or holds credentials beyond the
 * workflow's read token (GITHUB_TOKEN, optional for local runs).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { checkContract, type ContractReport } from './contract.ts';
import { applyUpdate, updateGitleaksRulesRow, type LockFile } from './lock.ts';
import {
  bumpKind,
  chooseRelease,
  COOLDOWN_DAYS,
  decideMerge,
  fill,
  gitBlobSha,
  healthProblems,
  parseChecksums,
  type ReleaseInfo,
  type VerificationKind,
} from './policy.ts';

const ROOT = new URL('../../../', import.meta.url).pathname;
const LOCK_PATH = join(ROOT, 'tasks/shiftguard/tools.lock.json');
const RULES_README = join(ROOT, 'tasks/shiftguard/rules/README.md');
const SOURCES_PATH = join(ROOT, 'packages/updater/tool-sources.json');
const OIDC_ISSUER = 'https://token.actions.githubusercontent.com';

interface Verify {
  kind: VerificationKind;
  bundle?: string;
  certificate?: string;
  signature?: string;
  identity?: string;
  file?: string;
}

interface ToolSource {
  repo: string;
  tag: string;
  license: string;
  assets: Record<string, string>;
  verify: Verify;
  rules?: { path: string; target: string };
}

interface Sources {
  tools: Record<string, ToolSource>;
}

export interface UpdateSummary {
  tool: string;
  from: string;
  to?: string;
  bump?: string;
  verification: VerificationKind;
  verified: boolean;
  verificationNotes: string[];
  healthProblems: string[];
  waiting?: { version: string; readyOn: string };
  releaseUrl?: string;
  publishedAt?: string;
}

interface GitHubAsset {
  name: string;
  browser_download_url: string;
  digest?: string | null;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      tool: { type: 'string' },
      out: { type: 'string' },
      temp: { type: 'string' },
      summary: { type: 'string' },
      contract: { type: 'string' },
      body: { type: 'string' },
    },
  });
  switch (command) {
    case 'update':
      return update(required(values.tool, '--tool'), required(values.out, '--out'));
    case 'contract':
      return contract(required(values.temp, '--temp'));
    case 'decide':
      return decide(
        required(values.summary, '--summary'),
        required(values.contract, '--contract') === 'passed',
        required(values.body, '--body'),
      );
    case 'health':
      return health(required(values.out, '--out'));
    default:
      throw new Error('Usage: cli.ts <update|contract|decide|health> [options]');
  }
}

async function update(tool: string, out: string): Promise<void> {
  const sources = await readJson<Sources>(SOURCES_PATH);
  const source = sources.tools[tool];
  if (source === undefined) throw new Error(`Unknown tool "${tool}"`);
  const lock = await readJson<LockFile>(LOCK_PATH);
  const pinned = lock.tools[tool];
  if (pinned === undefined) throw new Error(`${tool} is not pinned in tools.lock.json`);

  const repo = await github<{ archived: boolean; license: { spdx_id: string } | null }>(
    `repos/${source.repo}`,
  );
  const summary: UpdateSummary = {
    tool,
    from: pinned.version,
    verification: source.verify.kind,
    verified: false,
    verificationNotes: [],
    healthProblems: healthProblems(tool, {
      archived: repo.archived,
      license: repo.license?.spdx_id ?? null,
      expectedLicense: source.license,
    }),
  };

  const releases = await github<
    { tag_name: string; published_at: string | null; draft: boolean; prerelease: boolean }[]
  >(`repos/${source.repo}/releases?per_page=30`);
  const choice = chooseRelease(
    releases.map((r): ReleaseInfo => ({
      tag: r.tag_name,
      publishedAt: r.published_at ?? '',
      draft: r.draft,
      prerelease: r.prerelease,
    })),
    {
      tagTemplate: source.tag,
      current: pinned.version,
      cooldownDays: COOLDOWN_DAYS[source.verify.kind],
      now: new Date(),
    },
  );
  if (choice.waiting !== undefined) summary.waiting = choice.waiting;

  // Some projects publish releases without binaries (Checkov often does): take the newest
  // ready release that has every asset this tool needs.
  let picked:
    { version: string; tag: string; publishedAt: string; assets: GitHubAsset[] } | undefined;
  for (const candidate of choice.ready) {
    const release = await github<{ assets: GitHubAsset[] }>(
      `repos/${source.repo}/releases/tags/${encodeURIComponent(candidate.tag)}`,
    );
    const missing = requiredAssets(source, candidate.version).filter(
      (name) => !release.assets.some((a) => a.name === name),
    );
    if (missing.length === 0) {
      picked = { ...candidate, assets: release.assets };
      break;
    }
    log(`${tool}: ${candidate.version} skipped (missing ${missing.join(', ')})`);
  }
  if (picked === undefined) {
    log(`${tool}: ${pinned.version} is current${waitingNote(choice.waiting)}`);
    await writeJson(out, summary);
    return;
  }

  const { version, tag, publishedAt } = picked;
  Object.assign(summary, {
    to: version,
    bump: bumpKind(pinned.version, version),
    publishedAt,
    releaseUrl: `https://github.com/${source.repo}/releases/tag/${tag}`,
  });
  log(`${tool}: ${pinned.version} -> ${version} (${summary.bump ?? ''}), published ${publishedAt}`);
  const release = { assets: picked.assets };
  const dir = await mkdtemp(join(tmpdir(), `sg-update-${tool}-`));
  const platforms: Record<string, { url: string; sha256: string }> = {};
  let allVerified = true;
  for (const [platform, template] of Object.entries(source.assets)) {
    const name = fill(template, { version });
    const asset = findAsset(release.assets, name);
    const file = join(dir, name);
    await download(asset.browser_download_url, file);
    const sha256 = sha256Of(await readFile(file));
    const notes = await verifyAsset(source, asset, file, sha256, release.assets, version, dir);
    summary.verificationNotes.push(...notes.map((n) => `${platform}: ${n}`));
    if (notes.some((n) => n.startsWith('FAILED'))) allVerified = false;
    platforms[platform] = {
      url: `https://github.com/${source.repo}/releases/download/${tag}/${name}`,
      sha256,
    };
  }
  summary.verified = allVerified;
  if (!allVerified) {
    log(`${tool}: verification failed; nothing written`);
    await writeJson(out, summary);
    process.exitCode = 1;
    return;
  }

  await writeFile(
    LOCK_PATH,
    `${JSON.stringify(applyUpdate(lock, tool, version, platforms), null, 2)}\n`,
  );
  if (source.rules !== undefined) {
    await updateRules(source, tag, version, summary);
  }
  await writeJson(out, summary);
}

async function verifyAsset(
  source: ToolSource,
  asset: GitHubAsset,
  file: string,
  sha256: string,
  assets: readonly GitHubAsset[],
  version: string,
  dir: string,
): Promise<string[]> {
  const notes: string[] = [];
  // GitHub's own digest of the uploaded asset: always checked when present.
  const digest = asset.digest?.replace(/^sha256:/, '');
  if (digest !== undefined) {
    notes.push(digest === sha256 ? 'GitHub asset digest matches' : 'FAILED: GitHub digest differs');
  } else if (source.verify.kind === 'github-digest') {
    notes.push('FAILED: GitHub did not report a digest for the asset');
  }

  const v = source.verify;
  const values = { version, asset: asset.name };
  switch (v.kind) {
    case 'github-digest':
      break;
    case 'checksums': {
      const sums = join(dir, 'checksums.txt');
      await download(findAsset(assets, fill(v.file ?? '', values)).browser_download_url, sums);
      const expected = parseChecksums(await readFile(sums, 'utf8')).get(asset.name);
      notes.push(
        expected === sha256 ? 'upstream checksums file matches' : 'FAILED: checksums file differs',
      );
      break;
    }
    case 'sigstore-bundle': {
      const bundle = join(dir, `${asset.name}.bundle.json`);
      await download(findAsset(assets, fill(v.bundle ?? '', values)).browser_download_url, bundle);
      notes.push(cosign(['--bundle', bundle], v, file));
      break;
    }
    case 'cosign-cert': {
      const cert = join(dir, `${asset.name}.cert`);
      const sig = join(dir, `${asset.name}.sig`);
      await download(
        findAsset(assets, fill(v.certificate ?? '', values)).browser_download_url,
        cert,
      );
      await download(findAsset(assets, fill(v.signature ?? '', values)).browser_download_url, sig);
      notes.push(cosign(['--certificate', cert, '--signature', sig], v, file));
      break;
    }
  }
  return notes;
}

/** Keyless Sigstore check: signed by the upstream release workflow, logged in Rekor. */
function cosign(material: string[], v: Verify, file: string): string {
  const binary = process.env['COSIGN'];
  if (binary === undefined || binary === '') return 'FAILED: cosign not available (set COSIGN)';
  try {
    execFileSync(
      binary,
      [
        'verify-blob',
        ...material,
        '--certificate-identity-regexp',
        v.identity ?? '^$',
        '--certificate-oidc-issuer',
        OIDC_ISSUER,
        file,
      ],
      { stdio: 'pipe' },
    );
    return 'Sigstore signature verified (upstream release workflow)';
  } catch (error) {
    const stderr = (error as { stderr?: Buffer }).stderr?.toString().trim() ?? '';
    return `FAILED: Sigstore verification: ${stderr.slice(0, 300)}`;
  }
}

async function updateRules(
  source: ToolSource,
  tag: string,
  version: string,
  summary: UpdateSummary,
): Promise<void> {
  const rules = source.rules;
  if (rules === undefined) return;
  const content = Buffer.from(
    await (
      await fetchOk(`https://raw.githubusercontent.com/${source.repo}/${tag}/${rules.path}`)
    ).arrayBuffer(),
  );
  const expected = await github<{ sha: string }>(
    `repos/${source.repo}/contents/${rules.path}?ref=${encodeURIComponent(tag)}`,
  );
  const blob = gitBlobSha(content, (d) => createHash('sha1').update(d).digest('hex'));
  if (blob !== expected.sha) throw new Error(`Rules file blob ${blob} != upstream ${expected.sha}`);
  await writeFile(join(ROOT, rules.target), content);
  await writeFile(
    RULES_README,
    updateGitleaksRulesRow(await readFile(RULES_README, 'utf8'), version, blob),
  );
  summary.verificationNotes.push(`rules ${rules.path}: git blob ${blob} matches the tag`);
}

async function contract(temp: string): Promise<void> {
  const workDirs = (await readdir(temp)).filter((d) => d.startsWith('shiftguard-'));
  if (workDirs.length !== 1) throw new Error(`Expected one task run in ${temp}`);
  const report = await readJson<ContractReport>(
    join(temp, workDirs[0] ?? '', 'shiftguard-report.json'),
  );
  const problems = checkContract(report);
  for (const p of problems) log(`contract: ${p}`);
  log(problems.length === 0 ? 'contract: passed' : 'contract: FAILED');
  process.exitCode = problems.length === 0 ? 0 : 1;
}

async function decide(
  summaryPath: string,
  contractPassed: boolean,
  bodyPath: string,
): Promise<void> {
  const s = await readJson<UpdateSummary>(summaryPath);
  const decision = decideMerge({
    bump: (s.bump ?? 'none') as Parameters<typeof decideMerge>[0]['bump'],
    verification: s.verification,
    verified: s.verified,
    healthProblems: s.healthProblems,
    contractPassed,
  });
  const body = [
    `Updates **${s.tool}** from \`${s.from}\` to \`${s.to ?? '?'}\` (${s.bump ?? '?'}), released ${s.publishedAt?.slice(0, 10) ?? '?'}. [Release notes](${s.releaseUrl ?? ''})`,
    '',
    `**Verification (${s.verification})**`,
    ...s.verificationNotes.map((n) => `- ${n}`),
    `- Cooldown: ${String(COOLDOWN_DAYS[s.verification])} days since release`,
    `- Demo contract test: ${contractPassed ? 'passed' : 'FAILED'}`,
    '',
    decision.autoMerge
      ? '**Auto-merge:** enabled. GitHub merges this once every required check passes.'
      : `**Needs a human review:**\n${decision.reasons.map((r) => `- ${r}`).join('\n')}`,
    '',
    '_Opened by the ShiftGuard scanner update bot (packages/updater)._',
  ].join('\n');
  await writeFile(bodyPath, body);
  process.stdout.write(`${JSON.stringify(decision)}\n`);
}

async function health(out: string): Promise<void> {
  const sources = await readJson<Sources>(SOURCES_PATH);
  const problems: string[] = [];
  for (const [tool, source] of Object.entries(sources.tools)) {
    const repo = await github<{
      archived: boolean;
      license: { spdx_id: string } | null;
      pushed_at: string;
    }>(`repos/${source.repo}`);
    problems.push(
      ...healthProblems(tool, {
        archived: repo.archived,
        license: repo.license?.spdx_id ?? null,
        expectedLicense: source.license,
      }),
    );
  }
  await writeFile(out, problems.map((p) => `- ${p}`).join('\n'));
  for (const p of problems) log(`health: ${p}`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}

/** Binaries plus the verification material each needs. */
function requiredAssets(source: ToolSource, version: string): string[] {
  const names: string[] = [];
  const v = source.verify;
  for (const template of Object.values(source.assets)) {
    const asset = fill(template, { version });
    const values = { version, asset };
    names.push(asset);
    if (v.kind === 'sigstore-bundle') names.push(fill(v.bundle ?? '', values));
    if (v.kind === 'cosign-cert') {
      names.push(fill(v.certificate ?? '', values), fill(v.signature ?? '', values));
    }
    if (v.kind === 'checksums') names.push(fill(v.file ?? '', values));
  }
  return [...new Set(names)];
}

function findAsset(assets: readonly GitHubAsset[], name: string): GitHubAsset {
  const asset = assets.find((a) => a.name === name);
  if (asset === undefined) throw new Error(`Release has no asset "${name}"`);
  return asset;
}

async function github<T>(path: string): Promise<T> {
  const token = process.env['GITHUB_TOKEN'];
  const response = await fetchOk(`https://api.github.com/${path}`, {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token === undefined || token === '' ? {} : { Authorization: `Bearer ${token}` }),
  });
  return (await response.json()) as T;
}

async function download(url: string, file: string): Promise<void> {
  if (!url.startsWith('https://github.com/')) throw new Error(`Refusing download from ${url}`);
  const response = await fetchOk(url);
  await writeFile(file, Buffer.from(await response.arrayBuffer()));
}

async function fetchOk(url: string, headers: Record<string, string> = {}): Promise<Response> {
  const response = await fetch(url, { headers, redirect: 'follow' });
  if (!response.ok) throw new Error(`${url}: HTTP ${String(response.status)}`);
  return response;
}

function sha256Of(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

function required(value: string | undefined, flag: string): string {
  if (value === undefined || value === '') throw new Error(`Missing ${flag}`);
  return value;
}

function waitingNote(waiting: UpdateSummary['waiting']): string {
  return waiting === undefined
    ? ''
    : `; ${waiting.version} waits until ${waiting.readyOn} (cooldown)`;
}

function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
