# ADR 0006: Code analysis engine (SAST): Opengrep

**English** · [Español](0006-code-analysis-engine.es.md)

- Status: **accepted** (2026-12-21)
- Context: Phase 2 asks for "Semgrep" for code analysis.

## Context

- **Semgrep CE** stopped publishing binaries on GitHub: it is installed with `pip` (Python on the agent) or Docker. It does not fit the ShiftGuard pattern (pinned binary, SHA-256, agent cache) and it adds a chain of Python dependencies.
- The official rules (`semgrep/semgrep-rules`) use the _Semgrep Rules License v1.0_, which is not open source: it allows internal use, but not redistributing them inside a product.
- **Opengrep** is a fork of Semgrep CE (LGPL-2.1), maintained by several companies, with per-platform binaries on GitHub signed with Sigstore (`.sig` + `.cert`), and compatible with Semgrep's rule syntax and SARIF output.

## Decision

1. Use **Opengrep** as the SAST engine, with a pinned version and SHA-256 in `tools.lock.json`, like Trivy, Checkov and Gitleaks. It runs as a separate process (not linked), so the LGPL does not affect the MIT license of ShiftGuard.
2. Rules:
   - **ShiftGuard's own pack** (MIT), focused on OWASP Top 10, packaged and pinned inside the task.
   - User rules from `shiftguard.yml` (paths inside the repo).
   - `semgrep-rules` only as an option the user turns on: it is downloaded on their agent from a pinned, verified commit; ShiftGuard never packages it.
3. No telemetry and no rule download by default.

## Consequences

- Same supply chain model for all scanners; no Python on the agent.
- The own pack covers less than the Semgrep registry; user rules and the `semgrep-rules` option make up for it.
- If Opengrep stopped being maintained, switching to Semgrep CE would only affect the installer: rules and SARIF are compatible.
