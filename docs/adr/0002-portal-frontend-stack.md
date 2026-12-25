# ADR 0002 — Framework and stack of the web portal

**English** · [Español](0002-portal-frontend-stack.es.md)

- Status: **accepted** (2026-12-21)
- Date: 2026-12-21
- Depends on: [ADR 0001](0001-portal-hosting.md) (own portal on AWS with the BFF pattern)

> [ADR 0011](0011-shared-interface.md) replaces the components, tables, charts and forms of this decision. React, Vite, TanStack Router and Query still apply.

## Context and requirements

The portal is an **authenticated internal application** (dashboard, tables, exception forms, audit). Requirements that filter the choice:

1. **Secure by default:** automatic escaping against XSS, compatible with a **strict CSP** (no `unsafe-inline` or `unsafe-eval`) and, ideally, with Trusted Types.
2. **Fit with the architecture:** the portal is served **static** from S3 + CloudFront and all the logic lives in the BFF (Lambda). It needs no SEO or server rendering: every page is behind login.
3. **Reuse:** TypeScript shared with `packages/core` (zod schemas, finding model) and with the UI of the ADO extension, which already has to be React (`azure-devops-ui`).
4. **"Enterprise" ecosystem:** tables with thousands of rows, charts, validated forms, accessibility.
5. **Longevity and market:** maintained for years and relevant in interviews.

## Options evaluated (versions as of December 2026)

| Option                              | Type            | Key notes                                                                                                                                                                                                                   |
| ----------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **React 19 + Vite 8 (SPA)**         | Static SPA      | Same UI language as the extension; largest ecosystem; no frontend server                                                                                                                                                    |
| **Angular 22**                      | Static SPA      | The best built-in security: contextual sanitization, native Trusted Types, XSRF protection in `HttpClient`, CSP _nonce_ support                                                                                             |
| **Next.js 16**                      | SSR / RSC       | Excellent for public sites; here it adds an unnecessary server runtime. Recent history of serious flaws of its own: authorization bypass in middleware (CVE-2025-29927) and RCE in React Server Components (CVE-2025-55182) |
| **React Router 8 (framework mode)** | SSR or SPA      | Powerful, but its main value is SSR, which we do not need                                                                                                                                                                   |
| **Vue 3 + Vite / Nuxt 4**           | SPA or SSR      | Very good DX; shares no components with the extension                                                                                                                                                                       |
| **SvelteKit 3 (adapter-static)**    | Static SPA      | Small bundles; smaller enterprise ecosystem (tables, accessible components)                                                                                                                                                 |
| **SolidStart**                      | SSR/SPA         | Excellent performance; small ecosystem and market                                                                                                                                                                           |
| **Blazor WebAssembly**              | WASM SPA        | Another stack (.NET); large payload; the CSP requires `wasm-unsafe-eval`                                                                                                                                                    |
| **HTMX + templates in Lambda**      | Server-rendered | Minimal JS surface, but interactive dashboards get complicated and the BFF becomes an HTML server                                                                                                                           |
| **Astro 7**                         | Content sites   | Meant for content; not its strength for an app with a lot of state                                                                                                                                                          |

## Decision matrix

Score from 1 to 5, weighted.

| Criterion (weight)                     | React+Vite | Angular | Vue+Vite | SvelteKit | Next.js | Astro | Blazor WASM | HTMX |
| -------------------------------------- | :--------: | :-----: | :------: | :-------: | :-----: | :---: | :---------: | :--: |
| Secure by default (25 %)               |     4      |  **5**  |    4     |     4     |    3    |   3   |      4      |  4   |
| Fit: static + BFF + strict CSP (20 %)  |   **5**    |  **5**  |  **5**   |     4     |    2    |   4   |      3      |  3   |
| Reuse with extension and `core` (15 %) |   **5**    |    3    |    3     |     3     |    4    |   4   |      1      |  2   |
| Enterprise ecosystem (15 %)            |   **5**    |    4    |    4     |     3     |  **5**  |   3   |      3      |  2   |
| Longevity / maintenance (10 %)         |   **5**    |  **5**  |    4     |     4     |    4    |   4   |      4      |  3   |
| Market / interviews (10 %)             |   **5**    |    4    |    4     |     3     |  **5**  |   3   |      3      |  2   |
| DX and testing (5 %)                   |   **5**    |    4    |  **5**   |   **5**   |    4    |   4   |      3      |  3   |
| **Total**                              |  **4.75**  |  4.40   |   4.10   |   3.65    |  3.60   | 3.50  |    3.05     | 2.85 |

## Decision

**React 19 + Vite 8 as a static SPA.** Angular is the solid alternative (it wins on built-in security), but React wins in total because:

- The ADO extension **is already React**: one mental model, shared components and hooks (filters, findings table, severity badges) and less dependency surface to audit.
- With a static SPA **there is no frontend server to attack**: the only server code is the BFF, which is ours and is under authorization tests.
- The points where Angular is better (Trusted Types, XSRF) are covered explicitly with controls (see below).

Next.js is ruled out for this case, not because it is bad, but because its value (SSR, RSC, SEO) does not apply to an authenticated console, and its server runtime adds attack surface and deployment complexity on AWS.

## Concrete portal stack

| Need                       | Choice                                         | Why                                                                                                                                             |
| -------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Build                      | Vite 8 + TypeScript `strict`                   | Fast, static output with external scripts (compatible with a CSP without `unsafe-inline`)                                                       |
| Routing                    | TanStack Router                                | Routes and **typed search params validated with zod**: filters live in the URL safely                                                           |
| Server data                | TanStack Query                                 | Cache, retries and loading states without own code                                                                                              |
| Tables                     | TanStack Table + virtualization                | Thousands of findings without slowing the browser                                                                                               |
| Components                 | shadcn/ui (Radix) + Tailwind CSS 4             | Accessible; the code is copied into the repo (auditable, no runtime vendor); Tailwind generates static CSS, so the CSP needs no `unsafe-inline` |
| Charts                     | Recharts                                       | SVG rendered by React (no `innerHTML`)                                                                                                          |
| Forms                      | react-hook-form + zod                          | The same schemas the BFF validates                                                                                                              |
| Markdown (SARIF rule help) | react-markdown **without** raw HTML            | Scanner text is not trusted                                                                                                                     |
| i18n                       | i18next (ES / EN)                              | Consistent with the bilingual documentation                                                                                                     |
| Testing                    | Vitest + Testing Library, Playwright, axe-core | Unit, e2e and accessibility                                                                                                                     |

Visual alternative: **Fluent UI React v9** gives the Microsoft look (consistent with ADO), but its CSS-in-JS (Griffel) injects styles at runtime and requires _nonces_ or AOT extraction to keep the strict CSP. It is possible, but it adds complexity.

## Frontend security controls

1. **CSP** (header from CloudFront):
   `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'; upgrade-insecure-requests; require-trusted-types-for 'script'`
   (Trusted Types is validated in a _spike_; if a library breaks it, that is documented and it stays in report-only mode in the meantime).
2. **Lint rule** that forbids `dangerouslySetInnerHTML`, `eval`, `new Function` and `javascript:` links.
3. **No tokens in the browser** (BFF): nothing in `localStorage`/`sessionStorage`.
4. **Anti-CSRF**: `X-CSRF-Token` header on mutations + `SameSite=Strict` cookie + `Origin` check in the BFF.
5. **Minimal, reviewed dependencies**: lockfile, Dependabot, ShiftGuard scanning the portal itself, SBOM in every release.
6. **Subresource Integrity** unnecessary (everything is served from the same origin), and **zero third-party CDNs** at runtime.

## Consequences

- What Angular ships by default (Trusted Types, XSRF) has to be configured explicitly. Controls and tests cover it.
- The extension UI uses React with `azure-devops-ui` and the portal uses React with shadcn/ui: logic and hooks are shared, not visual components.
