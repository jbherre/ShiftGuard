// Publishes a new version of the extension to the Visual Studio Marketplace.
//
//   npm run release -- <patch|minor|major|keep> [--dry-run] [--yes]
//
//   patch|minor|major  bump the extension and the task to the next version (kept in sync)
//   keep               publish the version already in vss-extension.json (not published yet)
//   --dry-run          bump, test and package, then restore the files; publishes nothing
//   --yes              skip the confirmation prompt
//
// The Marketplace PAT is read from AZURE_DEVOPS_EXT_PAT or asked for (hidden input). It is never
// written to disk or printed. Create it with only the "Marketplace (Publish)" scope and a short
// expiry, and revoke it when you are done.
//
// On success it commits the version bump and creates the tag vX.Y.Z locally; pushing is up to you.
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const root = new URL('..', import.meta.url).pathname;
const MANIFEST = 'vss-extension.json';
const TASK = 'tasks/shiftguard/task.json';

const args = process.argv.slice(2);
const bump = args.find((a) => !a.startsWith('--'));
const dryRun = args.includes('--dry-run');
const assumeYes = args.includes('--yes');

if (!['patch', 'minor', 'major', 'keep'].includes(bump ?? '')) {
  fail('Usage: npm run release -- <patch|minor|major|keep> [--dry-run] [--yes]');
}
if (Number(process.versions.node.split('.')[0]) < 24) {
  fail(`Node 24 or later is required (found ${process.version}); run "nvm use" first.`);
}

const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
const run = (cmd, a) => execFileSync(cmd, a, { cwd: root, stdio: 'inherit' });

// 1. Start from a clean, known state.
if (git('status', '--porcelain') !== '') {
  fail('The working tree has uncommitted changes. Commit or stash them first.');
}
const branch = git('rev-parse', '--abbrev-ref', 'HEAD');

// 2. Work out the version.
const manifestText = await readFile(join(root, MANIFEST), 'utf8');
const taskText = await readFile(join(root, TASK), 'utf8');
const manifest = JSON.parse(manifestText);
const current = manifest.version;
const { Major, Minor, Patch } = JSON.parse(taskText).version;
if (`${Major}.${Minor}.${Patch}` !== current) {
  console.warn(
    `Note: task ${Major}.${Minor}.${Patch} differs from extension ${current}; both will be set.`,
  );
}
const next = bump === 'keep' ? current : nextVersion(current, bump);
const tag = `v${next}`;
if (git('tag', '--list', tag) !== '') fail(`Tag ${tag} already exists: that version was released.`);

console.log(`\nShiftGuard release`);
console.log(`  version   ${current} -> ${next}${bump === 'keep' ? ' (keep)' : ''}`);
console.log(
  `  branch    ${branch}${branch === 'main' ? '' : '   (not main: use it only to test)'}`,
);
console.log(`  publisher ${manifest.publisher}`);
console.log(
  `  mode      ${dryRun ? 'dry run (nothing is published)' : 'publish to the Marketplace'}\n`,
);

if (
  !dryRun &&
  !assumeYes &&
  !(await confirm(`Publish ${manifest.publisher}.${manifest.id} ${next}? [y/N] `))
) {
  fail('Cancelled.');
}

// 3. Bump the extension and the task together: agents only download a task again when its
//    version changes, so a new extension with the same task version would keep the old task.
const [major, minor, patch] = next.split('.').map(Number);
await writeFile(
  join(root, MANIFEST),
  manifestText.replace(/"version":\s*"[^"]+"/, `"version": "${next}"`),
);
await writeFile(
  join(root, TASK),
  taskText.replace(
    /"version":\s*\{[^}]*\}/,
    `"version": { "Major": ${major}, "Minor": ${minor}, "Patch": ${patch} }`,
  ),
);
const restore = async () => {
  await writeFile(join(root, MANIFEST), manifestText);
  await writeFile(join(root, TASK), taskText);
};
if (JSON.parse(await readFile(join(root, TASK), 'utf8')).version.Patch !== patch) {
  await restore();
  fail(`Could not update the version in ${TASK}.`);
}

try {
  // 4. Same checks as CI, then the package.
  run('npm', ['ci', '--no-audit', '--no-fund']);
  run('npm', ['run', 'verify']);
  run('npm', ['run', 'test:rules']);
  run('npm', ['run', 'package']);
} catch {
  await restore();
  fail('Checks or packaging failed; versions restored. Nothing was published.');
}
const vsix = join(root, '.out', `${manifest.publisher}.${manifest.id}-${next}.vsix`);

if (dryRun) {
  await restore();
  console.log(`\nDry run OK: ${vsix}\nVersions restored; nothing was published.`);
  process.exit(0);
}

// 5. Publish. tfx only takes the PAT as an argument; it is not logged.
// --no-wait-validation: once the upload is accepted the version exists. Waiting for the
// Marketplace validation can time out after a successful upload, and treating that as a
// failure would undo the bump of a version that was in fact published.
const token = process.env.AZURE_DEVOPS_EXT_PAT || (await askSecret('Marketplace PAT (hidden): '));
if (!token) {
  await restore();
  fail('No PAT given. Nothing was published.');
}
try {
  execFileSync(
    join(root, 'node_modules/.bin/tfx'),
    [
      'extension',
      'publish',
      '--vsix',
      vsix,
      '--auth-type',
      'pat',
      '--token',
      token,
      '--no-prompt',
      '--no-wait-validation',
    ],
    { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] },
  );
} catch {
  await restore();
  fail('Publishing failed (check the PAT scope and expiry). Versions restored.');
}

// 6. Record what was released.
if (bump !== 'keep') {
  git('add', MANIFEST, TASK);
  git('commit', '-m', `chore(release): ${tag}`);
}
git('tag', '-a', tag, '-m', `ShiftGuard ${tag}`);
console.log(
  `\nUploaded ${next}. The Marketplace validates it in a few minutes; then organizations`,
);
console.log(
  'with the extension installed update on their own (new scopes need an admin approval).',
);
console.log(`Local commit and tag ${tag} created. Push them with:`);
console.log(`  git push && git push origin ${tag}`);

function nextVersion(version, kind) {
  const parts = version.split('.').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    fail(`"${version}" in ${MANIFEST} is not x.y.z`);
  }
  const [a, b, c] = parts;
  if (kind === 'major') return `${a + 1}.0.0`;
  if (kind === 'minor') return `${a}.${b + 1}.0`;
  return `${a}.${b}.${c + 1}`;
}

function confirm(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(/^y(es)?$/i.test(answer.trim()));
    });
  });
}

/**
 * Reads a secret with the terminal in raw mode: the terminal never echoes the keys, and nothing
 * is written back except the prompt. Pasting works. Refuses to run without a TTY.
 */
function askSecret(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      resolve('');
      return;
    }
    process.stdout.write(question);
    let value = '';
    const cleanup = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          resolve(value.trim());
          return;
        }
        if (ch === '\u0003') {
          cleanup();
          process.exit(130); // Ctrl+C
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.on('data', onData);
    stdin.resume();
  });
}

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}
