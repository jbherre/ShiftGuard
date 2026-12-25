# ADR 0003 — Node.js version

**English** · [Español](0003-node-runtime.es.md)

- Status: **accepted** (2026-12-21)

## Context

The initial requirement said "Node 20", but Node 20 reached end of life in April 2026: it no longer gets security patches. Using an unsupported runtime in a security tool would be contradictory.

Azure Pipelines (`azure-pipelines-task-lib` 5.x) supports the `Node16`, `Node20_1` and `Node24` handlers. The agent picks the newest handler it supports among those the task declares.

## Decision

- **Task:** `task.json` declares `Node24` as the main handler and `Node20_1` as a fallback, for self-hosted agents that do not have Node 24 yet. The code compiles to ES2022, which works on both.
- **Development and CI:** Node 24 LTS (`.nvmrc`). Node ≥ 22.12 is accepted for local work, which is the minimum of current Vitest and ESLint.
- **Lambdas (Phase 3):** `nodejs24.x` runtime.

## Consequences

- CI tests run on Node 24; a smoke test also validates the bundle on Node 20 while the fallback exists.
- When Azure Pipelines retires `Node20_1`, the fallback is removed without changing code.
