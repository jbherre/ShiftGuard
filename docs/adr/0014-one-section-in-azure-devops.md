# ADR 0014: One section in Azure DevOps

**English** · [Español](0014-one-section-in-azure-devops.es.md)

- Status: **accepted** (2026-12-25)

## Context

ShiftGuard was spread out: the project hub in _Pipelines_, Governance in _Repos_ and a tab in each build. You had to know where to look.

## Decision

1. **One "ShiftGuard" section in the project menu** (`ms.vss-web.hub-group`), with Overview, Exceptions, Findings, Audit and Setup. The ShiftGuard extension creates it.
2. **They are still two extensions.** Governance requests `vso.code_write`; someone who only wants to see results should not have to grant it. Its entries point to the section of the other one, so it needs ShiftGuard to be installed. The Marketplace does not allow requiring that in the manifest (_Unsupported requirement_): its page says so.
3. **The same menu inside each view,** because full screen hides the Azure DevOps one. It links by address, so it does not depend on how the side menu was built.
4. **Full screen by default,** with a button to leave it. The browser remembers who leaves. The build tab does not use it: it shares the page with the other tabs of the run.

## Alternatives

| Option                       | Why not                                                              |
| ---------------------------- | -------------------------------------------------------------------- |
| A single extension           | It would ask for code write permission even from those who only scan |
| A single hub with everything | Same reason: the hub uses the permissions of its extension           |
| Ask which extensions exist   | Needs another permission just to draw a menu                         |

## Consequences

- **Publishing order:** first ShiftGuard, which brings the section, then Governance.
- Overview shows the Governance entries when there is a sign it is in use: a pipeline with `governance: azure-devops`, or having opened it before in that browser.
- The side menu names are in English, because the manifest does not allow translations for hubs. Inside the views they are translated.
- **To check in a real organization:** Microsoft's documentation does not say whether an extension can put entries in another one's section. If it cannot, Governance goes back to _Repos_ and the views menu still joins them.
