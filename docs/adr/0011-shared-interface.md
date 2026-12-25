# ADR 0011: One interface for the portal and the extension

**English** · [Español](0011-shared-interface.es.md)

- Status: **accepted** (2026-12-21)
- Adjusts: [ADR 0002](0002-portal-frontend-stack.md) (components, tables, charts and forms)

## Context

The extension used `azure-devops-ui`, tied to React 16, and the portal was going to use shadcn/ui, Tailwind and Recharts. That would mean two interfaces, two React versions and every fix done twice. Also, the central piece of the approved design, the gate, does not exist in any library.

## Decision

1. **`@shiftguard/design` package** with components, themes, motion, formats and texts. The portal, the build tab and the hub use it.
2. **React 19 everywhere.** The extension bundles its own React, so it does not depend on the one Azure DevOps uses.
3. **Own CSS with variables.** Inside Azure DevOps its font, its blue and its theme are kept.
4. **Own SVG and native elements** (`<dialog>`, `<details>`): they work with the strict CSP without exceptions.
5. **One text catalog** in Spanish and English with i18next. A test checks that both have the same keys and variables.
6. **Motion only to explain a change**, without libraries. With `prefers-reduced-motion` none of it runs.
7. **`zod` without dynamic compilation** in the portal (`jitless`): by default it uses `new Function`, which the CSP forbids.

## Alternatives

| Option                          | Why not                                                                    |
| ------------------------------- | -------------------------------------------------------------------------- |
| Keep `azure-devops-ui`          | Forces React 16 and does not work in the portal                            |
| shadcn/ui, Radix and Tailwind   | Many dependencies for few common components; the gate is custom either way |
| Recharts                        | Three simple charts do not justify its weight                              |
| TanStack Table, react-hook-form | Not needed yet. To be reviewed with the exception forms (4b)               |
| Fluent UI React v9              | Injects styles in the browser, which complicates the CSP                   |

## Consequences

- An improvement reaches the three views at once.
- Accessibility is our responsibility: axe checks every view in CI. `eslint-plugin-jsx-a11y` does not support ESLint 10 yet.
- The tab weighs about 840 kB because it carries its own React and its texts.
- If Azure DevOps changes its look, `ui/src/host.css` has to be adjusted by hand.
