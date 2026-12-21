// Runs the Opengrep rule-pack tests (tasks/shiftguard/test/rules) with the pinned binary.
// Linux x64/arm64 only (the pinned builds); elsewhere it explains how to run it in Docker.
// --strict makes a rule file that fails to load an error instead of a silent skip.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { arch, platform } from 'node:os';
import { join, resolve } from 'node:path';

const TASK = 'tasks/shiftguard';
const key = `${platform()}-${arch()}`;
const platformKey = { 'linux-x64': 'linux-x64', 'linux-arm64': 'linux-arm64' }[key];
if (platformKey === undefined) {
  console.log(
    `Opengrep rule tests need Linux (this is ${key}). Run them in Docker:\n` +
      '  docker run --rm -v "$PWD:/w" -w /w node:24-trixie node scripts/test-rules.mjs',
  );
  process.exit(process.env.CI ? 1 : 0);
}

const lock = JSON.parse(await readFile(join(TASK, 'tools.lock.json'), 'utf8'));
const tool = lock.tools.opengrep;
const entry = tool.platforms[platformKey];
const dir = join('.out', 'tools', `opengrep-${tool.version}`);
const binary = resolve(dir, entry.binary);

let data = await readFile(binary).catch(() => undefined);
if (data === undefined || sha256(data) !== entry.sha256) {
  console.log(`Downloading Opengrep ${tool.version} (${platformKey})`);
  const response = await fetch(entry.url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`Download failed: HTTP ${String(response.status)}`);
  data = Buffer.from(await response.arrayBuffer());
  const actual = sha256(data);
  if (actual !== entry.sha256) {
    throw new Error(`Checksum mismatch: expected ${entry.sha256}, got ${actual}`);
  }
  await mkdir(dir, { recursive: true });
  await writeFile(binary, data, { mode: 0o755 });
}
await chmod(binary, 0o755);

execFileSync(binary, ['scan', '--test', '--strict', '--config', 'rules/opengrep', 'test/rules'], {
  cwd: TASK,
  stdio: 'inherit',
  env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' },
});

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}
