# ADR 0002 — Framework y stack del portal web

[English](0002-portal-frontend-stack.md) · **Español**

- Estado: **aceptado** (2026-12-21)
- Fecha: 2026-12-21
- Depende de: [ADR 0001](0001-portal-hosting.es.md) (portal propio en AWS con patrón BFF)

> El [ADR 0011](0011-shared-interface.es.md) reemplaza los componentes, tablas, gráficos y formularios de esta decisión. React, Vite, TanStack Router y Query siguen vigentes.

## Contexto y requisitos

El portal es una **aplicación interna autenticada** (dashboard, tablas, formularios de excepciones, auditoría). Requisitos que filtran la elección:

1. **Seguridad por defecto:** escape automático contra XSS, compatible con una **CSP estricta** (sin `unsafe-inline` ni `unsafe-eval`) y, idealmente, con Trusted Types.
2. **Encaje con la arquitectura:** el portal se sirve **estático** desde S3 + CloudFront y toda la lógica vive en el BFF (Lambda). No necesita SEO ni renderizado en servidor: todas las páginas están detrás de login.
3. **Reutilización:** TypeScript compartido con `packages/core` (esquemas zod, modelo de hallazgos) y con la UI de la extensión de ADO, que ya es React por obligación (`azure-devops-ui`).
4. **Ecosistema "enterprise":** tablas con miles de filas, gráficos, formularios validados, accesibilidad.
5. **Longevidad y mercado:** que se mantenga por años y que sea relevante en entrevistas.

## Opciones evaluadas (versiones de diciembre de 2026)

| Opción                              | Tipo                | Notas clave                                                                                                                                                                                                                        |
| ----------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **React 19 + Vite 8 (SPA)**         | SPA estática        | Mismo lenguaje de UI que la extensión; ecosistema más grande; cero servidor de frontend                                                                                                                                            |
| **Angular 22**                      | SPA estática        | La mejor seguridad integrada: sanitización contextual, Trusted Types nativos, protección XSRF en `HttpClient`, soporte de _nonce_ en CSP                                                                                           |
| **Next.js 16**                      | SSR / RSC           | Excelente en sitios públicos; aquí agrega un runtime de servidor innecesario. Historial reciente de fallos graves propios: bypass de autorización en middleware (CVE-2025-29927) y RCE en React Server Components (CVE-2025-55182) |
| **React Router 8 (modo framework)** | SSR o SPA           | Potente, pero su valor principal es el SSR que no necesitamos                                                                                                                                                                      |
| **Vue 3 + Vite / Nuxt 4**           | SPA o SSR           | Muy buena DX; no comparte componentes con la extensión                                                                                                                                                                             |
| **SvelteKit 3 (adapter-static)**    | SPA estática        | Bundles pequeños; ecosistema enterprise menor (tablas, componentes accesibles)                                                                                                                                                     |
| **SolidStart**                      | SSR/SPA             | Excelente rendimiento; ecosistema y mercado pequeños                                                                                                                                                                               |
| **Blazor WebAssembly**              | SPA WASM            | Otro stack (.NET); payload grande; la CSP exige `wasm-unsafe-eval`                                                                                                                                                                 |
| **HTMX + plantillas en Lambda**     | Server-rendered     | Superficie JS mínima, pero dashboards interactivos se complican y el BFF se vuelve servidor de HTML                                                                                                                                |
| **Astro 7**                         | Sitios de contenido | Pensado para contenido; para una app con mucho estado no es su punto fuerte                                                                                                                                                        |

## Matriz de decisión

Puntaje de 1 a 5, ponderado.

| Criterio (peso)                              | React+Vite | Angular | Vue+Vite | SvelteKit | Next.js | Astro | Blazor WASM | HTMX |
| -------------------------------------------- | :--------: | :-----: | :------: | :-------: | :-----: | :---: | :---------: | :--: |
| Seguridad por defecto (25 %)                 |     4      |  **5**  |    4     |     4     |    3    |   3   |      4      |  4   |
| Encaje: estático + BFF + CSP estricta (20 %) |   **5**    |  **5**  |  **5**   |     4     |    2    |   4   |      3      |  3   |
| Reutilización con extensión y `core` (15 %)  |   **5**    |    3    |    3     |     3     |    4    |   4   |      1      |  2   |
| Ecosistema enterprise (15 %)                 |   **5**    |    4    |    4     |     3     |  **5**  |   3   |      3      |  2   |
| Longevidad / mantenimiento (10 %)            |   **5**    |  **5**  |    4     |     4     |    4    |   4   |      4      |  3   |
| Mercado / entrevistas (10 %)                 |   **5**    |    4    |    4     |     3     |  **5**  |   3   |      3      |  2   |
| DX y pruebas (5 %)                           |   **5**    |    4    |  **5**   |   **5**   |    4    |   4   |      3      |  3   |
| **Total**                                    |  **4.75**  |  4.40   |   4.10   |   3.65    |  3.60   | 3.50  |    3.05     | 2.85 |

## Decisión

**React 19 + Vite 8 como SPA estática.** Angular es la alternativa sólida (gana en seguridad integrada), pero React gana en el total porque:

- La extensión de ADO **ya es React**: un solo modelo mental, componentes y hooks compartidos (filtros, tabla de hallazgos, badges de severidad) y menos superficie de dependencias que auditar.
- Con una SPA estática **no hay servidor de frontend que atacar**: el único código de servidor es el BFF, que es nuestro y está bajo pruebas de autorización.
- Los puntos donde Angular es mejor (Trusted Types, XSRF) se cubren explícitamente con controles (ver abajo).

Next.js queda descartado para este caso, no por ser malo, sino porque su valor (SSR, RSC, SEO) no aplica a una consola autenticada y su runtime de servidor agrega superficie de ataque y complejidad de despliegue en AWS.

## Stack concreto del portal

| Necesidad                        | Elección                                       | Por qué                                                                                                                                                |
| -------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Build                            | Vite 8 + TypeScript `strict`                   | Rápido, salida estática con scripts externos (compatible con CSP sin `unsafe-inline`)                                                                  |
| Rutas                            | TanStack Router                                | Rutas y **search params tipados y validados con zod**: los filtros viven en la URL de forma segura                                                     |
| Datos del servidor               | TanStack Query                                 | Caché, reintentos y estados de carga sin código propio                                                                                                 |
| Tablas                           | TanStack Table + virtualización                | Miles de hallazgos sin degradar el navegador                                                                                                           |
| Componentes                      | shadcn/ui (Radix) + Tailwind CSS 4             | Accesibles; el código se copia al repo (auditable, sin proveedor en runtime); Tailwind genera CSS estático, así que la CSP no necesita `unsafe-inline` |
| Gráficos                         | Recharts                                       | SVG renderizado por React (sin `innerHTML`)                                                                                                            |
| Formularios                      | react-hook-form + zod                          | Los mismos esquemas que valida el BFF                                                                                                                  |
| Markdown (ayuda de reglas SARIF) | react-markdown **sin** HTML crudo              | El texto de los escáneres no es confiable                                                                                                              |
| i18n                             | i18next (ES / EN)                              | Coherente con la documentación bilingüe                                                                                                                |
| Pruebas                          | Vitest + Testing Library, Playwright, axe-core | Unitarias, e2e y accesibilidad                                                                                                                         |

Alternativa visual: **Fluent UI React v9** da el aspecto de Microsoft (coherente con ADO), pero su CSS-in-JS (Griffel) inyecta estilos en runtime y obliga a usar _nonces_ o extracción AOT para mantener la CSP estricta. Se puede, pero suma complejidad.

## Controles de seguridad del frontend

1. **CSP** (cabecera desde CloudFront):
   `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'; upgrade-insecure-requests; require-trusted-types-for 'script'`
   (Trusted Types se valida en un _spike_; si alguna librería lo rompe, se documenta y se deja en modo report-only mientras tanto).
2. **Regla de lint** que prohíbe `dangerouslySetInnerHTML`, `eval`, `new Function` y enlaces `javascript:`.
3. **Sin tokens en el navegador** (BFF): nada en `localStorage`/`sessionStorage`.
4. **Anti-CSRF**: cabecera `X-CSRF-Token` en mutaciones + cookie `SameSite=Strict` + verificación de `Origin` en el BFF.
5. **Dependencias mínimas** y revisadas: lockfile, Dependabot, ShiftGuard escaneando el propio portal, SBOM en cada release.
6. **Subresource Integrity** innecesario (todo se sirve desde el mismo origen), y **cero CDNs de terceros** en runtime.

## Consecuencias

- Hay que configurar explícitamente lo que Angular trae de serie (Trusted Types, XSRF). Queda cubierto con controles y pruebas.
- La UI de la extensión usa React con `azure-devops-ui` y la del portal React con shadcn/ui: se comparten lógica y hooks, no componentes visuales.
