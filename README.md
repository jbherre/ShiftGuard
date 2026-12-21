# ShiftGuard

[![CI](https://github.com/jbherre/ShiftGuard/actions/workflows/ci.yml/badge.svg)](https://github.com/jbherre/ShiftGuard/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/jbherre/ShiftGuard/badge)](https://scorecard.dev/viewer/?uri=github.com/jbherre/ShiftGuard)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**English** · [Español](README.es.md)

> Shift-left security for Azure DevOps. One pipeline task runs the scanners, merges their
> results into a single SARIF, applies your policy and time-boxed exceptions, and gates the
> build by severity. Every run gets a **ShiftGuard** tab to explore the findings.

![ShiftGuard tab on a pipeline run](docs/images/shiftguard-tab.png)

🚧 **Status:** Phase 1 (MVP): the task, the tab and the demo work. The extension is in private preview on the Marketplace.

## Why

Security scanners are easy to add and hard to live with: each one has its own output, its
own severity scale and its own way to ignore things. Findings get ignored forever, and nobody
knows who accepted which risk. ShiftGuard puts one policy, one report and one exception process
in front of all of them.

## How it works

```mermaid
flowchart LR
    dev[Developer push / PR] --> pipe[Azure Pipeline]
    subgraph agent[Linux agent]
        task[ShiftGuard@1 task]
        lock[(tools.lock.json<br/>pinned versions + SHA-256)]
        trivy[Trivy<br/>dependencies / CVEs]
        checkov[Checkov<br/>IaC / Dockerfile]
        task -- verify and install --> lock
        task --> trivy & checkov
        trivy & checkov -- SARIF --> norm[Normalize<br/>severity, fingerprints]
        norm --> policy[shiftguard.yml<br/>exclude, overrides, exceptions]
        policy --> gate{Severity gate}
    end
    pipe --> task
    gate -- pass / fail --> pipe
    gate --> out[Run summary · pipeline issues<br/>CodeAnalysisLogs SARIF · report attachment]
    out --> tab[ShiftGuard tab<br/>React + azure-devops-ui]
```

1. **Install, verified.** Scanner versions are pinned in `tools.lock.json` (bundled in the task).
   Every download, and every cache hit, is checked against its SHA-256 before it runs.
2. **Scan.** Each scanner runs from the repository root with a minimal environment: no pipeline
   variables or secrets, telemetry off, and its output cannot inject `##vso` logging commands.
3. **Normalize.** Results become one model: one severity scale, and fingerprints that survive
   line moves so exceptions do not break when code shifts.
4. **Apply policy.** Excludes, severity overrides and exceptions from `shiftguard.yml`.
5. **Gate.** The build fails on findings at or above the threshold. If a scanner cannot run, the
   gate **fails closed**.
6. **Publish.** A run summary, pipeline issues with file and line, the merged SARIF as the
   `CodeAnalysisLogs` artifact, and the report that feeds the tab.

## Installation

1. Install **ShiftGuard** (publisher `jcbherre`) from the Visual Studio Marketplace in your
   Azure DevOps organization. During the preview, ask to have it shared with your organization.
2. Add the task to a pipeline that runs on Linux:

```yaml
pool:
  vmImage: ubuntu-latest # Checkov needs glibc 2.38+ (Ubuntu 24.04)

steps:
  - checkout: self
  - task: ShiftGuard@1
    name: shiftguard
    inputs:
      failOnSeverity: high # critical | high | medium | none
```

| Input                  | Default                            | Description                                                                                                                        |
| ---------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `tools`                | from `shiftguard.yml`, else `auto` | `auto` (each scanner runs only if the repo has files for it) or a comma-separated list: `trivy`, `checkov`, `gitleaks`, `opengrep` |
| `failOnSeverity`       | from `shiftguard.yml`, else `high` | `critical`, `high`, `medium`, or `none` (report only)                                                                              |
| `configFile`           | `shiftguard.yml` if present        | Policy file, relative to the repository root                                                                                       |
| `pullRequest`          | `comment-and-status`               | On Azure Repos PR builds: `comment-and-status`, `status` or `off` (see below)                                                      |
| `publishSarifArtifact` | `true`                             | Publish the merged SARIF as the `CodeAnalysisLogs` artifact                                                                        |

Output variables: `ShiftGuardGateStatus` (`passed`, `passed-with-issues`, `failed`) and
`ShiftGuardBlocking`, e.g. `$(shiftguard.ShiftGuardGateStatus)`. `ShiftGuardReportDir` is the folder
with `shiftguard-report.json` and `shiftguard.sarif`, for later steps.

Task inputs take precedence over `shiftguard.yml`, which takes precedence over the defaults.
The log shows where each effective setting came from.

### AWS Security Hub (optional)

Send each main-branch report to AWS Security Hub with temporary credentials (OIDC, no stored
keys). Terraform in `infra/` creates everything; the guide is [docs/AWS.md](docs/AWS.md) (Spanish).

### Project hub

**Pipelines → ShiftGuard** shows the latest result of every pipeline in the project that runs
ShiftGuard (pull request validations excluded), read from the reports of recent runs:

- **Overview:** gate, blocking findings and counts by severity per pipeline, with **Scan now**
  to queue a run on the default branch (after a confirmation).
- **Trends:** active findings by severity per day, for one pipeline or the whole project.
- **Policy simulator:** how many pipelines would fail with another threshold or `gateOn` scope.
- **Scanners:** the scanner versions of each pipeline's latest run against the pinned ones.
- **Training:** the most frequent weaknesses (CWE), with MITRE and OWASP Cheat Sheet links.

It has no backend: each user sees only the pipelines they can already see.

### Pull requests

On pull request builds of Azure Repos, ShiftGuard:

- Posts the **`shiftguard/gate`** status on the latest iteration. Add it as a required status in
  the branch policy (_Status checks → Add status policy_) to block merging on blocking findings.
- Keeps **one** summary comment up to date. The thread stays active while something blocks and
  resolves itself once the gate passes.

- Compares with the latest ShiftGuard report of the **target branch** (same pipeline): each
  finding is marked **new** or pre-existing by fingerprint, and the comment shows how many are
  new and how many were fixed. With `gateOn: new`, only new findings block ("clean as you
  code"); without a baseline report every finding can block.
- Lists **material changes** that need a security reviewer even when no scanner complains: the
  ShiftGuard policy, pipeline definitions, scanner ignore files and code owners; dependency
  manifests and infrastructure files are mentioned too.

It uses the job's own short-lived token, never a PAT. The build service identity
(`<Project> Build Service`) needs **Contribute to pull requests** on the repository. If posting
fails, the task logs a warning: the gate result never depends on it. GitHub repositories are
skipped, because that would need a GitHub credential.

## Configuration: `shiftguard.yml`

```yaml
version: 1

tools: auto # or a list: [trivy, checkov, gitleaks, opengrep]
opengrep:
  rules: [security/opengrep] # optional: your own rules, added to the built-in pack
failOnSeverity: high

# Repository-relative globs. Findings in these files are dropped and counted as "excluded".
exclude:
  - 'tests/fixtures/**'

# Make a rule stricter or looser for this repository.
severityOverrides:
  CKV_DOCKER_7: high

# Every exception is a formal, time-boxed decision.
exceptions:
  - id: EXC-2026-0001
    type: risk-acceptance # false-positive | remediation-pending | risk-acceptance
    scope: # exactly one of: fingerprint | rule + path | rule + package
      rule: CKV_AWS_24
      path: terraform/main.tf
    reason: 'Bastion reachable only through the corporate VPN (compensating control)'
    approvedBy: [security.lead, risk.owner]
    ticket: https://dev.azure.com/org/project/_workitems/edit/123
    expires: 2027-02-28
```

### Exception rules

| Type                  | Critical | High | Medium | Low / info |
| --------------------- | -------: | ---: | -----: | ---------: |
| `false-positive`      |     365d | 365d |   365d |       365d |
| `remediation-pending` |      14d |  30d |    90d |       180d |
| `risk-acceptance`     |      30d |  90d |   180d |       365d |

- No wildcards in scopes. Secrets can only be excepted as `false-positive`.
- Exceptions **expire**: after `expires`, the finding blocks again. The tab and the run summary
  warn 14 days before.
- Exceptions live in the repository, so they are **approved in a pull request** (use branch
  policies and `CODEOWNERS` on `shiftguard.yml`). The tab offers a ready-to-paste entry scoped to
  the finding's fingerprint.
- Suppressed findings stay visible, with their exception id, approvers and expiry.

Full process: [docs/security/exception-management.md](docs/security/exception-management.md).

## Security design

- **Least privilege:** the extension requests only `vso.build_execute`, which includes
  `vso.build` (read). The tab and the hub read reports with the user's own session, and "Scan
  now" can queue a pipeline only if that user already may; the extension holds no token, and
  there are no PATs ([ADR 0008](docs/adr/0008-hub-build-execute-scope.md)).
- **Supply chain:** pinned scanner versions with SHA-256 checks; pinned npm dependencies with
  install scripts disabled; GitHub Actions pinned by commit; CodeQL and OpenSSF Scorecard;
  Dependabot with a cooldown.
- **Untrusted input:** SARIF and the report attachment are validated with schemas and size
  limits; file paths cannot escape the repository; only `https` links are rendered.
- **Dogfooding:** the CI scans this repository with the task built in the same run.

Threat model: [docs/security/threat-model.md](docs/security/threat-model.md).

## Try the demo

[`demo/`](demo/) is an intentionally vulnerable app (old Django, lodash, express; an insecure
Dockerfile; public S3 and open security groups in Terraform). Copy it into an Azure DevOps
repository and run [`demo/azure-pipelines.yml`](demo/azure-pipelines.yml): the gate fails with
about 130 findings, and one is suppressed by a risk acceptance.

## Repository layout

```text
packages/core     SARIF normalization, policy, exceptions and gate (pure TypeScript, 99% coverage)
tasks/shiftguard  The ShiftGuard@1 pipeline task (azure-pipelines-task-lib)
ui                The ShiftGuard tab (React 16 + azure-devops-ui, the versions Azure DevOps hosts)
demo              Intentionally vulnerable sample and its pipeline
docs              Plan, architecture, ADRs, threat model, exception process
infra             AWS backend with Terraform (Phase 3)
```

## Development

```bash
nvm use                  # Node 24 LTS
npm ci                   # lockfile only, install scripts disabled
npm run verify           # format, lint, typecheck, tests with coverage
npm run package          # builds the task and the UI, creates .out/*.vsix
npm run dev -w @shiftguard/ui   # the tab with a sample report at http://localhost:5173
```

### Releasing

```bash
npm run release -- patch --dry-run   # bump, verify, package; restores the files, publishes nothing
npm run release -- patch             # same, then publishes to the Marketplace (minor | major | keep)
```

The script bumps the extension and the task to the same version (agents only download a task
again when its version changes), runs the same checks as CI, packages, and publishes with
`tfx`. It asks for the Marketplace PAT without echoing it, or reads `AZURE_DEVOPS_EXT_PAT`.
Create the PAT with only the **Marketplace (Publish)** scope and a short expiry. On success it
creates a local commit and the `vX.Y.Z` tag; pushing them is up to you.

## Roadmap

| Phase | Scope                                                                                |
| ----- | ------------------------------------------------------------------------------------ |
| 1     | Task with Trivy and Checkov, SARIF, gate, exceptions, run tab, demo ✅               |
| 2     | Gitleaks and Opengrep, pull request integration, project hub with trends ✅          |
| 3     | AWS: Security Hub (ASFF), S3 for SARIF, Inspector for ECR, OIDC with no stored keys  |
| 4     | Web portal: exception workflow, dashboards, Entra ID sign-in                         |
| 5–6   | Azure DevOps posture management and standardized repos and pipelines from blueprints |

Details: [docs/PLAN.md](docs/PLAN.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ·
[docs/POSTURE.md](docs/POSTURE.md) · [docs/PROVISIONING.md](docs/PROVISIONING.md) ·
[docs/METRICS.md](docs/METRICS.md) (Spanish).

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately as described in
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Juan Camilo Barrientos Herrera
