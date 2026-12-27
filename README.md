# ShiftGuard

[![CI](https://github.com/jbherre/ShiftGuard/actions/workflows/ci.yml/badge.svg)](https://github.com/jbherre/ShiftGuard/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/jbherre/ShiftGuard/badge)](https://scorecard.dev/viewer/?uri=github.com/jbherre/ShiftGuard)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**English** · [Español](README.es.md)

> Shift-left security for Azure DevOps. One pipeline task runs the scanners, merges their
> results into a single SARIF, applies your policy and time-boxed exceptions, and gates the
> build by severity. Every run gets a **ShiftGuard** tab to explore the findings.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/portal-overview-dark.png" />
  <img src="docs/images/portal-overview-light.png" alt="ShiftGuard portal: one lane per repository, one cell per finding, and the fixes that open the gate" />
</picture>

<sub>The web portal with sample data. Each cell is a finding; what sits left of the post stops the build. Mark a fix and see which pipeline opens.</sub>

| Part                                         | Status                                                                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pipeline task, pull requests, scanners       | Working. Private preview on the Marketplace                                                                                                             |
| Build tab and project hub                    | Working. Private preview on the Marketplace                                                                                                             |
| AWS: reports, history and Security Hub       | Working, optional                                                                                                                                       |
| Web portal: overview, pipelines and findings | Deployed to a test account, optional                                                                                                                    |
| Exceptions and audit in the portal           | Built, optional. The pipeline checks who approved each one with `governance: aws`                                                                       |
| Exceptions with approvals and no cloud       | Second extension, in private preview. [Not tested in a real organization yet](docs/GOVERNANCE-MODES.md#7-what-has-to-be-checked-in-a-real-organization) |

**[Try the demo](https://jbherre.github.io/ShiftGuard/)**: invented data, no account.

[A quick tour](#a-quick-tour) · [How it works](#how-it-works) · [Installation](#installation) · [Configuration](#configuration-shiftguardyml) · [Security](#security-design) · [Development](#development) · [Documentation](docs/README.md)

## Why

Security scanners are easy to add and hard to live with: each one has its own output, its
own severity scale and its own way to ignore things. Findings get ignored forever, and nobody
knows who accepted which risk. ShiftGuard puts one policy, one report and one exception process
in front of all of them.

## A quick tour

### Know what to fix first

130 findings are not 130 tasks. ShiftGuard groups them by the change that closes them and puts
first the ones that unblock builds. Open any finding to see the smallest upgrade that fixes it.

![A finding in the portal: how to fix it, where it is and when it is due](docs/images/portal-finding.png)

### Accept a risk, with an owner and a date

An exception covers one finding until a date. Whoever asks cannot approve, high and critical
findings need two people, and every decision stays in the audit trail. In the demo you can ask as
the developer and approve as the others.

![An exception in the portal: the request, its approvals and the decision](docs/images/portal-request.png)

### On every pipeline run

The **ShiftGuard** tab shows what stopped the build, file by file, and lets you ask for an
exception.

![ShiftGuard tab of a build: lanes per file and the fixes that open the gate](docs/images/build-tab.png)

### For the whole project

The hub compares pipelines and simulates another policy before you change yours.

![Project hub with the policy simulator, dark theme](docs/images/hub-dark.png)

### Also

|                                                           One pipeline and its latest scans                                                            |                                      On your phone                                      |
| :----------------------------------------------------------------------------------------------------------------------------------------------------: | :-------------------------------------------------------------------------------------: |
| <img src="docs/images/portal-pipeline.png" width="560" alt="One pipeline: its fixes, its gate and how many findings stopped each of the last scans" /> | <img src="docs/images/portal-phone.png" width="200" alt="Portal overview on a phone" /> |

English and Spanish, light and dark, keyboard friendly, and tested against WCAG 2.2 AA with axe.

## How it works

```mermaid
flowchart LR
    dev[Push or pull request] --> task
    subgraph ado[Azure DevOps]
        task[ShiftGuard@1 task] --> scan[Trivy, Checkov,<br/>Gitleaks, Opengrep]
        scan -- SARIF --> norm[Normalize]
        norm --> policy[Policy and<br/>approved exceptions]
        policy --> gate{Severity gate}
        gate --> views[Build tab, hub<br/>and PR comment]
    end
    subgraph aws[AWS, optional]
        s3[(S3 reports)] --> ingest[Lambda ingest]
        ingest --> db[(DynamoDB)]
        ingest --> hub[Security Hub]
        db --> api[Lambda API]
        api --> portal[Web portal]
    end
    gate -- report, OIDC --> s3
```

1. **Install, verified.** Scanner versions are pinned in `tools.lock.json` (bundled in the task).
   Every download, and every cache hit, is checked against its SHA-256 before it runs.
2. **Scan.** Each scanner runs from the repository root with a minimal environment: no pipeline
   variables or secrets, telemetry off, and its output cannot inject `##vso` logging commands.
3. **Normalize.** Results become one model: one severity scale, and fingerprints that survive
   line moves so exceptions do not break when code shifts.
4. **Apply policy.** `shiftguard.yml` can make it stricter. Exceptions come only from a central
   registry, where [someone else approved them](#exceptions-with-approvals-optional).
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
| `governance`           | `none`                             | Registry of approved exceptions: `none`, `azure-devops` or `aws` (see below)                                                       |
| `exceptionsDirectory`  | empty                              | With `aws`: folder where an earlier step left the approved exceptions                                                              |
| `pullRequest`          | `comment-and-status`               | On Azure Repos PR builds: `comment-and-status`, `status` or `off` (see below)                                                      |
| `language`             | `en`                               | Language of the run summary and of the pull request comment and status: `en` or `es`. The log stays in English                     |
| `publishSarifArtifact` | `true`                             | Publish the merged SARIF as the `CodeAnalysisLogs` artifact                                                                        |

Output variables: `ShiftGuardGateStatus` (`passed`, `passed-with-issues`, `failed`) and
`ShiftGuardBlocking`, e.g. `$(shiftguard.ShiftGuardGateStatus)`. `ShiftGuardReportDir` is the folder
with `shiftguard-report.json` and `shiftguard.sarif`, for later steps.

Task inputs take precedence over `shiftguard.yml`, which takes precedence over the defaults.
The log shows where each effective setting came from.

### AWS Security Hub (optional)

Send each main-branch report to AWS Security Hub with temporary credentials (OIDC, no stored
keys). Terraform in `infra/` creates everything; the guide, with each AWS service, its cost and its
limits, is [docs/AWS.md](docs/AWS.md).

### Web portal (optional)

One place for the pipelines of every project, with sign-in, MFA and roles. You can
also try it on your computer with sample data (see [Development](#development)). Guide:
[docs/PORTAL.md](docs/PORTAL.md).

### Exceptions with approvals (optional)

Exceptions never live in the repository that they are about, because whoever writes the code could
approve their own. They are kept in a central registry, and the task checks who approved each one on
every scan:

| `governance`   | Where they are requested and approved                     | Needs                                      |
| -------------- | --------------------------------------------------------- | ------------------------------------------ |
| `none`         | Nowhere: no exception applies                             | Nothing (default)                          |
| `azure-devops` | In Azure DevOps, with the ShiftGuard Governance extension | A `shiftguard-config` repository, no cloud |
| `aws`          | In the web portal                                         | The AWS deployment                         |

Without permission over that registry, nobody can silence a finding. Guide:
[docs/GOVERNANCE-MODES.md](docs/GOVERNANCE-MODES.md).

### Project hub

**ShiftGuard**, in the menu of the project, has everything in one place: Overview and, with the
ShiftGuard Governance extension, Exceptions, Findings, Audit and Setup
([ADR 0014](docs/adr/0014-one-section-in-azure-devops.md)). It opens in full screen, with a button to
leave it. **Overview** shows the latest result of every pipeline in the project that runs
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

failOnSeverity: medium # stricter than the default, high
opengrep:
  rules: [security/opengrep] # optional: your own rules, added to the built-in pack

# Make a rule more severe for this repository.
severityOverrides:
  CKV_DOCKER_7: high
```

This file belongs to the repository, so whoever writes the code can change it. That is why it can only
make the gate **stricter**. The task ignores, and says so in the log, any `exceptions`, `exclude`, list
of `tools`, lower severity or threshold more permissive than the default.

The folders that do not count for a whole project, and its minimum threshold, go in the central
repository ([docs/GOVERNANCE-MODES.md](docs/GOVERNANCE-MODES.md#2-configuration-repository)).

### Exception rules

| Type                  | Critical | High | Medium | Low / info |
| --------------------- | -------: | ---: | -----: | ---------: |
| `false-positive`      |     365d | 365d |   365d |       365d |
| `remediation-pending` |      14d |  30d |    90d |       180d |
| `risk-acceptance`     |      30d |  90d |   180d |       365d |

- No wildcards in scopes. Secrets can only be excepted as `false-positive`.
- Exceptions **expire**: after `expires`, the finding blocks again. The tab and the run summary
  warn 14 days before.
- Whoever requests one cannot approve it, and once approved the **next scan applies it on its own**.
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
- **Portal:** no tokens in the browser, a strict Content Security Policy with Trusted Types, and
  every page tested in a real browser under that policy.
- **Untrusted input:** SARIF and the report attachment are validated with schemas and size
  limits; file paths cannot escape the repository; only `https` links are rendered.
- **Dogfooding:** the CI scans this repository with the task built in the same run.

Threat model: [docs/security/threat-model.md](docs/security/threat-model.md).

## Try the demo

[`demo/`](demo/) is an intentionally vulnerable app (old Django, lodash, express; an insecure
Dockerfile; public S3 and open security groups in Terraform). Copy it into an Azure DevOps
repository and run [`demo/azure-pipelines.yml`](demo/azure-pipelines.yml): the gate fails with
about 140 findings. None is suppressed: trying an exception needs a
[central registry](#exceptions-with-approvals-optional).

## Repository layout

```text
packages/core     SARIF normalization, policy, exceptions and gate (pure TypeScript, 99% coverage)
tasks/shiftguard  The ShiftGuard@1 pipeline task (azure-pipelines-task-lib)
packages/design   Shared interface: components, themes, motion and texts in two languages (React 19)
ui                The build tab and the project hub, inside Azure DevOps
portal            The web portal (React 19 + Vite, static)
governance        Second extension: exception requests and approvals inside Azure DevOps
services          AWS Lambdas: report ingestion, portal API, audit copy and exception registry
demo              Intentionally vulnerable sample and its pipeline
docs              Plan, architecture, ADRs, threat model, exception process
infra             AWS infrastructure with Terraform
design            Approved interface prototype
```

## Development

```bash
nvm use                  # Node 24 LTS
npm ci                   # lockfile only, install scripts disabled
npm run verify           # format, lint, typecheck, tests with coverage
npm run package          # builds the task and the UI, creates .out/*.vsix
npm run package:governance   # the same for ShiftGuard Governance
npm run dev -w @shiftguard/governance  # governance hub with sample data, http://localhost:5190
npm run dev -w @shiftguard/ui          # build tab and hub (?view=hub), http://localhost:5173
npm run dev -w @shiftguard/portal      # portal with sample data, no AWS, http://localhost:5174
npm run e2e -w @shiftguard/portal      # real browser and accessibility tests (needs Google Chrome)
npm run screenshots -w @shiftguard/portal   # retakes the images of this page
```

### Releasing

```bash
npm run release -- patch --dry-run   # bump, verify, package; restores the files, publishes nothing
npm run release -- patch             # same, then publishes to the Marketplace (minor | major | keep)
npm run release -- keep --governance  # ShiftGuard Governance, which has its own version
```

The script bumps the extension and the task to the same version (agents only download a task
again when its version changes), runs the same checks as CI, packages, and publishes with
`tfx`. It asks for the Marketplace PAT without echoing it, or reads
`AZURE_DEVOPS_EXT_PAT` from the environment or from `.env` (copy `.env.example`; git ignores it).
Create the PAT with only the **Marketplace (Publish)** scope and a short expiry. On success it
creates a local commit and the `vX.Y.Z` tag; pushing them is up to you.

## Roadmap

| Phase | Scope                                                                                  |
| ----- | -------------------------------------------------------------------------------------- |
| 1     | Task with Trivy and Checkov, SARIF, gate, exceptions, run tab, demo ✅                 |
| 2     | Gitleaks and Opengrep, pull request integration, project hub with trends ✅            |
| 3     | AWS: Security Hub (ASFF), S3 for SARIF, Inspector for ECR, OIDC with no stored keys ✅ |
| 4     | Web portal: findings and fixes ✅, exceptions and audit ✅, reminders                  |
| 5–6   | Azure DevOps posture management and standardized repos and pipelines from blueprints   |

All the documentation, by topic: [docs/README.md](docs/README.md).

Details: [docs/PLAN.md](docs/PLAN.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ·
[docs/POSTURE.md](docs/POSTURE.md) · [docs/PROVISIONING.md](docs/PROVISIONING.md) ·
[docs/METRICS.md](docs/METRICS.md).

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately as described in
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Juan Camilo Barrientos Herrera
