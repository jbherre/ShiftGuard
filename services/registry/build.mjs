// Bundles the Lambda (and its pinned AWS SDK client) into dist/index.mjs, zipped by Terraform.
import { build } from 'esbuild';
import { mkdir, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

const options = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  minify: true,
  sourcemap: false,
  legalComments: 'external',
  // Some SDK dependencies are CommonJS and call require().
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: 'info',
};

await build({ ...options, entryPoints: ['src/handler.ts'], outfile: 'dist/index.mjs' });
// Not in dist/, which is what Terraform zips: this one is run by hand.
await rm('dist-tools', { recursive: true, force: true });
await build({ ...options, entryPoints: ['src/republish.ts'], outfile: 'dist-tools/republish.mjs' });
