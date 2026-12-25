// Bundles the hub into dist/hub/ (JS + CSS). With --dev, serves it over the fake in memory.
import { build, context } from 'esbuild';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const dev = process.argv.includes('--dev');
const page = dev ? 'dev' : 'hub';
const dir = join('dist', page);

await rm('dist', { recursive: true, force: true });
await mkdir(dir, { recursive: true });
await copyFile(join('public', `${page}.html`), join(dir, 'index.html'));
const options = {
  entryPoints: { [page]: join('src', page, 'index.tsx') },
  outdir: dir,
  bundle: true,
  format: 'esm',
  target: ['chrome110', 'firefox110', 'safari16', 'edge110'],
  minify: !dev,
  sourcemap: dev ? 'inline' : false,
  legalComments: 'external',
  define: { 'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production') },
  jsx: 'automatic',
  loader: { '.woff2': 'file' },
  logLevel: 'info',
};
if (dev) {
  await copyFile('../ui/public/sample-report.json', join(dir, 'sample-report.json'));
  const ctx = await context(options);
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: dir, port: 5190 });
  console.log(`Dev page: http://localhost:${String(port)}/`);
} else {
  await build(options);
}
