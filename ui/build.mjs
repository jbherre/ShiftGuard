// Bundles each contribution into dist/<name>/ (JS + CSS + fonts), referenced by its HTML page.
import { build, context } from 'esbuild';
import { copyFile, mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

const dev = process.argv.includes('--dev');
const out = 'dist';
const pages = dev ? ['dev'] : ['build-tab', 'hub'];

// The hub compares each run's scanner versions with the ones this extension pins.
const lock = JSON.parse(await readFile('../tasks/shiftguard/tools.lock.json', 'utf8'));
const pinned = Object.fromEntries(Object.entries(lock.tools).map(([name, t]) => [name, t.version]));

await rm(out, { recursive: true, force: true });

for (const page of pages) {
  const dir = join(out, page);
  await mkdir(dir, { recursive: true });
  const options = {
    entryPoints: { [page]: join('src', page, 'index.tsx') },
    outdir: dir,
    bundle: true,
    format: 'esm',
    target: ['chrome110', 'firefox110', 'safari16', 'edge110'],
    minify: !dev,
    sourcemap: dev ? 'inline' : false,
    legalComments: 'external',
    define: {
      'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production'),
      __SHIFTGUARD_PINNED__: JSON.stringify(pinned),
    },
    loader: {
      '.woff': 'file',
      '.woff2': 'file',
      '.ttf': 'file',
      '.eot': 'file',
      '.svg': 'file',
      '.png': 'file',
    },
    logLevel: 'info',
  };
  await copyFile(join('public', `${page}.html`), join(dir, 'index.html'));
  if (dev) await copyFile(join('public', 'sample-report.json'), join(dir, 'sample-report.json'));
  if (dev) {
    const ctx = await context(options);
    await ctx.watch();
    const { port } = await ctx.serve({ servedir: dir, port: 5173 });
    console.log(`Dev harness: http://localhost:${String(port)}/`);
  } else {
    await build(options);
  }
}
