# ADR 0008: Project hub and the `vso.build_execute` scope

**English** · [Español](0008-hub-build-execute-scope.es.md)

- Status: **accepted** (2026-12-21)

## Context

Phase 2 asks for a project hub with trends and a "Scan now" button that queues the pipeline without a PAT. Up to 1.3.x the extension only requested `vso.build` (read). The threat model (T08) requires an ADR for each new permission.

## Decision

1. **Hub without a backend** (`ms.vss-web.hub` in _Pipelines_). It reads the `shiftguard-report` attachments of the project's recent completed builds with the session of the user who opens it. It excludes PR validations (their gate may be `new` and they do not represent the branch).
2. **Limits:** 60 days, 30 pipelines, 10 builds per pipeline, 6 requests in parallel. The latest build of each pipeline is read first; if it has no report, that pipeline generates no more requests.
3. **Validation:** each report goes through the same zod schema and size limit as the tab; only `https` URLs are linked.
4. **`vso.build_execute` scope** (includes `vso.build`) for "Scan now", which queues the definition on its default branch, with no parameters or variables, after an explicit confirmation.

## Alternatives

| Option                                       | Why not                                                          |
| -------------------------------------------- | ---------------------------------------------------------------- |
| Read-only with a link to the native run page | Does not meet the Phase 2 acceptance criterion                   |
| Queue from a backend with a service identity | Needs a backend and a credential with more reach than the user's |

## Consequences

- The SDK token is the user's: it can only queue if the user already has _Queue builds_ on that pipeline. It creates no new privileges; Azure DevOps applies its permissions and the pipeline's approvals/checks.
- When scopes change, an administrator of each organization must **approve the update** of the extension; until then it stays on the previous version.
- The hub only shows what the user can see: it does not work as a central view for someone without access to all pipelines (that is the portal, Phase 4).
