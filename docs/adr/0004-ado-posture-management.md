# ADR 0004 — Extend ShiftGuard to Azure DevOps posture management

**English** · [Español](0004-ado-posture-management.es.md)

- Status: **accepted** (2026-12-21)

## Context

The product owner wants ShiftGuard to be "DevSecOps in Azure DevOps as such": besides scanning code, it must check that the Azure DevOps configuration (organization, repos, pipelines, connections, permissions) follows rules, and let users define and manage them from the platform.

## Proposed decision

1. **New "ShiftGuard Posture" module** (Phase 5), described in [POSTURE.md](../POSTURE.md), which reuses the finding, severity, exception, audit and portal model already designed.
2. **Policy as code:** the rules live in a repository and the portal edits them through PRs. A lower level can make rules stricter but not looser; loosening is an exception with approval.
3. **Read-only by default:** the collector uses an auditor identity with no secrets (AWS → Entra ID federation). Remediation uses another identity, is off by default and always follows the _plan → approval → apply_ cycle.
4. **Move to Phase 2** the security scanning of pipeline YAML files and the required template (`extends` + _Required template_ check), because they need no backend.

## Alternatives considered

- **Do posture from the pipeline task:** ruled out because the pipeline token must not have organization permissions, and evaluation has to be continuous, not only when a build runs.
- **Use Microsoft Defender for Cloud (DevOps security):** it is a good commercial option, but it has a cost per resource, offers little rule customization and does not integrate the ShiftGuard exception workflow. ShiftGuard can complement it.
- **Automatic remediation without approval:** ruled out because a tool that can change permissions across the whole organization without human control is a bigger risk than the one it solves.

## Consequences

- A _spike_ has to verify the minimum permissions the collector needs. Some organization settings may require elevated permissions or poorly documented APIs.
- The attack surface grows: this is the most sensitive part of ShiftGuard and it has its own block in the threat model.
- The portfolio value rises a lot: it covers software supply chain security (CIS SSC, OWASP CI/CD Top 10, SLSA), not only code scanning.
