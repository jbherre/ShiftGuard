// Bundles the task into one file so the .vsix ships no node_modules.
import { build } from 'esbuild';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const out = 'dist';

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

await build({
  entryPoints: ['src/index.ts'],
  outfile: join(out, 'index.js'),
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: false,
  minify: false,
  legalComments: 'external',
  logLevel: 'info',
});

// The bundle is CommonJS. Pin that next to it so Node never reads it as ESM because of a
// "type": "module" package.json higher up (e.g. when run from inside this repository).
await writeFile(join(out, 'package.json'), `${JSON.stringify({ type: 'commonjs' })}\n`);
