// Builds the governance hub, stages only what ships, validates it and creates the .vsix.
//   node scripts/package-governance.mjs [--out <dir>]
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const outIndex = process.argv.indexOf('--out');
const outDir = outIndex > -1 ? process.argv[outIndex + 1] : join(root, '.out');
const stage = join(outDir, 'governance');

const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
const manifest = JSON.parse(await readFile(join(root, 'governance/vss-extension.json'), 'utf8'));

// Least privilege: fail the build if someone widens the scopes without updating this check.
// Branch policies are covered by vso.code_write; creating the repository is not, so a person does.
const allowedScopes = ['vso.build', 'vso.code_write', 'vso.project'];
const extra = manifest.scopes.filter((s) => !allowedScopes.includes(s));
if (extra.length > 0) throw new Error(`Unexpected scopes: ${extra.join(', ')}`);

run('node', ['build.mjs'], join(root, 'governance'));

await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });
const copies = [
  ['governance/vss-extension.json', 'vss-extension.json'],
  ['governance/overview.md', 'overview.md'],
  ['LICENSE', 'LICENSE'],
  ['images/icon.png', 'images/icon.png'],
  ['governance/dist/hub', 'hub'],
];
for (const [from, to] of copies) {
  await cp(join(root, from), join(stage, to), { recursive: true });
}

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
