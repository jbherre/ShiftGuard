// Local only: serves /api with the real API code over sample data in memory, and the built pages
// with the same security headers CloudFront sends. Never part of the published portal.
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { createDevApi } from './api.js';
import { runnerImport, type Connect, type Plugin } from 'vite';

interface ApiModule {
  createDevApi: typeof createDevApi;
}

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Read from Terraform, so what is tested here is what gets deployed. */
export function contentSecurityPolicy(): string {
  const terraform = readFileSync(here('../../infra/modules/portal/main.tf'), 'utf8');
  const block = /content_security_policy = join\("; ", \[([^\]]+)\]/.exec(terraform)?.[1] ?? '';
  const directives = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? '');
  if (directives.length === 0)
    throw new Error('No content security policy in infra/modules/portal');
  // Localhost has no https to upgrade to.
  return directives.filter((d) => d !== 'upgrade-insecure-requests').join('; ');
}

export function devApi(): Plugin {
  const handler = async (): Promise<Connect.NextHandleFunction> => {
    const { module } = await runnerImport<ApiModule>(here('./api.ts'));
    const api = module.createDevApi();
    return (req: IncomingMessage, res: ServerResponse, next) => {
      if (req.url?.startsWith('/api/') !== true) {
        next();
        return;
      }
      api(req, res).catch(next);
    };
  };
  return {
    name: 'shiftguard-dev-api',
    async configureServer(server) {
      server.middlewares.use(await handler());
    },
    async configurePreviewServer(server) {
      const policy = contentSecurityPolicy();
      server.middlewares.use((_req, res, next) => {
        res.setHeader('content-security-policy', policy);
        res.setHeader('x-content-type-options', 'nosniff');
        res.setHeader('referrer-policy', 'no-referrer');
        next();
      });
      server.middlewares.use(await handler());
    },
  };
}

/** GitHub Pages cannot send headers, so the policy goes in the page; and it has no rewrites. */
export function demoPage(): Plugin {
  return {
    name: 'shiftguard-demo-page',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: {
          'http-equiv': 'content-security-policy',
          // Browsers ignore this one outside of a header.
          content: contentSecurityPolicy()
            .split('; ')
            .filter((d) => !d.startsWith('frame-ancestors'))
            .join('; '),
        },
        injectTo: 'head-prepend',
      },
    ],
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const page = bundle['index.html'];
        if (page?.type !== 'asset') throw new Error('No index.html to copy');
        // Every address the site does not have as a file answers with this one: the app.
        this.emitFile({ type: 'asset', fileName: '404.html', source: page.source });
      },
    },
  };
}
