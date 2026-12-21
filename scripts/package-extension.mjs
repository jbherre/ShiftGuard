// Builds the task and the UI, stages only what ships, validates it and creates the .vsix.
//   node scripts/package-extension.mjs [--out <dir>]
// The staging folder is the exact content of the package: no sources, tests or node_modules.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const outIndex = process.argv.indexOf('--out');
const outDir = outIndex > -1 ? process.argv[outIndex + 1] : join(root, '.out');
const stage = join(outDir, 'extension');

const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
const readJson = async (path) => JSON.parse(await readFile(join(root, path), 'utf8'));

const manifest = await readJson('vss-extension.json');
const task = await readJson('tasks/shiftguard/task.json');

// The tab must only show up for runs of this exact task.
const tab = manifest.contributions.find((c) => c.type === 'ms.vss-build-web.build-results-tab');
if (!tab?.properties.supportsTasks.includes(task.id)) {
  throw new Error(`build-results-tab supportsTasks does not include the task id ${task.id}`);
}
// Least privilege: fail the build if someone widens the scopes without updating this check.
// vso.build_execute (includes vso.build) is for the hub's "Scan now": ADR 0008.
const allowedScopes = ['vso.build_execute'];
const extra = manifest.scopes.filter((s) => !allowedScopes.includes(s));
if (extra.length > 0) throw new Error(`Unexpected scopes: ${extra.join(', ')} (see docs/security)`);

run('node', ['build.mjs'], join(root, 'tasks/shiftguard'));
run('node', ['build.mjs'], join(root, 'ui'));

await rm(stage, { recursive: true, force: true });
await mkdir(join(stage, 'tasks/shiftguard'), { recursive: true });

const copies = [
  ['vss-extension.json', 'vss-extension.json'],
  ['docs/marketplace-overview.md', 'overview.md'],
  ['LICENSE', 'LICENSE'],
  ['images/icon.png', 'images/icon.png'],
  ['tasks/shiftguard/task.json', 'tasks/shiftguard/task.json'],
  ['tasks/shiftguard/icon.png', 'tasks/shiftguard/icon.png'],
  ['tasks/shiftguard/dist', 'tasks/shiftguard/dist'],
  ['ui/dist/build-tab', 'ui/build-tab'],
  ['ui/dist/hub', 'ui/hub'],
];
for (const [from, to] of copies) {
  await cp(join(root, from), join(stage, to), { recursive: true });
}

const bundle = await stat(join(stage, 'tasks/shiftguard/dist/index.js'));
console.log(`Task bundle: ${(bundle.size / 1024).toFixed(0)} KiB`);

run(join(root, 'node_modules/.bin/tfx'), [
  'extension',
  'create',
  '--root',
  stage,
  '--manifest-globs',
  'vss-extension.json',
  '--output-path',
  join(outDir, `${manifest.publisher}.${manifest.id}-${manifest.version}.vsix`),
  '--no-prompt',
]);
