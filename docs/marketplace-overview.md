# ShiftGuard

**Shift-left security for Azure Pipelines.** One task runs the scanners, merges their results
into a single SARIF, applies your policy and exceptions from `shiftguard.yml`, and gates the
build by severity. Every run gets a **ShiftGuard** tab to explore the findings.

> Preview. Linux agents: `ubuntu-latest` (24.04) or any x64 image with glibc 2.38+. Trivy also runs on ARM64.

## What you get

- **One task, several scanners:** Trivy (dependencies and CVEs), Checkov (Terraform,
  Dockerfile, Kubernetes, Helm, CloudFormation, Bicep, ARM), Gitleaks (secrets) and Opengrep
  (code). Versions are pinned and every
  download is checked against a SHA-256 before it runs.
- **A single SARIF:** findings are normalized (one severity scale, stable fingerprints that
  survive line moves) and published as the `CodeAnalysisLogs` artifact.
- **A severity gate:** fail on `critical`, `high` or `medium`, or `none` to only report.
  If a scanner cannot run, the gate fails closed.
- **Exceptions with control:** each exception has a type, a reason, approvers, a ticket and an
  expiry date. It is approved in a pull request, and it expires automatically. Suppressed
  findings stay visible.
- **A project hub (Pipelines → ShiftGuard):** the latest gate of every pipeline, trends by
  severity, a policy simulator, scanner freshness, the most frequent weaknesses (CWE) with
  training links, and "Scan now" to queue a pipeline.
- **A findings tab on every run:** what stopped the build, file by file, and which fixes open
  the gate. Search and filters, the smallest upgrade that fixes each vulnerability, and an
  exception request ready to paste. In English and Spanish.

## Quick start

```yaml
steps:
  - task: ShiftGuard@1
    inputs:
      failOnSeverity: high # critical | high | medium | none
```

Optional `shiftguard.yml` at the repository root:

```yaml
version: 1
tools: [trivy, checkov]
failOnSeverity: high
exclude: ['tests/fixtures/**']
severityOverrides:
  CKV_DOCKER_7: high
exceptions:
  - id: EXC-2026-0001
    type: risk-acceptance # false-positive | remediation-pending | risk-acceptance
    scope: { rule: CKV_AWS_24, path: terraform/main.tf }
    reason: 'Bastion reachable only through the corporate VPN'
    approvedBy: [security.lead]
    ticket: https://dev.azure.com/org/project/_workitems/edit/123
    expires: 2027-02-28
```

## Security and privacy

- The extension asks only for **`vso.build_execute`** (which includes read). The tab and the
  hub use your own session, so "Scan now" works only where you may already queue builds; the
  extension stores no token.
- Scanners run with a minimal environment (no pipeline secrets), with telemetry turned off,
  and their output cannot inject pipeline logging commands.
- Nothing leaves your agent except the scanner downloads from GitHub releases and the
  vulnerability database updates of Trivy.

Source code, documentation and issue tracker: <https://github.com/jbherre/ShiftGuard> (MIT).
