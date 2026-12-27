# ShiftGuard — Master plan (architecture, security and development)

**English** · [Español](PLAN.es.md)

> Status: **approved** on 2026-12-21. Later changes are recorded as ADRs in [adr/](adr/).
> Where this plan and an ADR differ, the ADR rules.
>
> Related documents:
>
> - [ARCHITECTURE.md](ARCHITECTURE.md): full diagrams (context, containers, AWS deployment, sequences, data, API, structure).
> - [security/exception-management.md](security/exception-management.md): cybersecurity exception process.
> - [adr/](adr/): architecture decisions.
> - [POSTURE.md](POSTURE.md): extension to Azure DevOps posture management (Phase 5).
> - [PROVISIONING.md](PROVISIONING.md): creation of repos, pipelines and permissions from a standard (Phase 5).
> - [METRICS.md](METRICS.md): catalog of metrics and measurements.

## 1. Vision

ShiftGuard is an open source DevSecOps platform with three faces:

1. **Azure DevOps extension**: a pipeline task (`ShiftGuard@1`) that runs several scanners, normalizes everything to SARIF, applies a policy (blocking severity + exceptions) and shows the findings inside Azure DevOps.
2. **AWS backend**: it receives the reports with authentication and no keys (OIDC), stores them, sends them to Security Hub and matches them with Amazon Inspector.
3. **Web portal**: a central console to see the security posture of all repos, manage policies and exceptions with an approval flow, and start scans.

Portfolio goal: show how to build a security tool **that is itself built securely** (secure-by-design, least privilege, zero static secrets, verifiable supply chain) and that can be explained decision by decision.

### Out of scope (for now)

- Windows/macOS agents (Linux only in the MVP).
- Multi-tenant SaaS (the portal is _single-tenant_: each user deploys their own with Terraform).
- Automatic fixing of findings.

## 2. Architecture

```mermaid
flowchart LR
  subgraph ADO[Azure DevOps]
    P[Pipeline] --> T[ShiftGuard@1 task]
    T -->|SARIF attachment + artifact| B[(Build)]
    B --> TAB[ShiftGuard tab]
    HUB[ShiftGuard project hub]
  end

  subgraph AWS
    S3R[(S3 SARIF reports<br/>KMS encrypted, versioned)]
    EB[EventBridge / Lambda ingest]
    DDB[(DynamoDB<br/>findings, policies,<br/>exceptions, audit)]
    SH[Security Hub]
    INS[Amazon Inspector / ECR]
    API[Lambda BFF]
    CF[CloudFront + S3<br/>static portal]
  end

  COGNITO[Amazon Cognito]
  USER((User))

  T -->|OIDC workload identity<br/>temporary IAM role| S3R
  S3R --> EB --> DDB
  EB -->|ASFF BatchImportFindings| SH
  INS --> SH
  USER --> CF
  CF --> API
  API -->|OIDC + PKCE| COGNITO
  API --> DDB
```

### Components

| Component          | Technology                                                | Responsibility                                                                                                            |
| ------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `tasks/shiftguard` | Node 20, TypeScript, azure-pipelines-task-lib, esbuild    | Install and run scanners, normalize to SARIF, apply policy, publish results, send to AWS (Phase 3)                        |
| `packages/core`    | Pure TypeScript, no I/O                                   | `Finding` model, severity, SARIF merge, policy and exception engine. Shared by the task, the extension UI and the backend |
| `ui/`              | React 19 + `packages/design` + azure-devops-extension-sdk | Build results tab and project hub                                                                                         |
| `services/api`     | Lambda (Node 24, TS) behind CloudFront                    | Portal BFF: session, authorization and REST API                                                                           |
| `services/ingest`  | Lambda                                                    | Processes new SARIF in S3, stores it in DynamoDB, sends ASFF to Security Hub                                              |
| `portal/`          | React 19 + Vite + TypeScript                              | Web console                                                                                                               |
| `packages/design`  | React 19, own CSS and SVG                                 | Interface shared by the portal, the tab and the hub                                                                       |
| `infra/`           | Terraform                                                 | All the AWS infrastructure, small modules, clean `terraform destroy`                                                      |
| `demo/`            | Vulnerable Dockerfile, deps, Terraform                    | End-to-end test and screenshots                                                                                           |

### Key decision: where the portal lives (accepted: option A)

| Option                                 | Pros                                                                                                                                  | Cons                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **A. Own portal on AWS (recommended)** | Central view of several organizations/projects; exception approval flow with audit; shows full AppSec (auth, RBAC, API, headers, WAF) | More attack surface to defend; low but not zero cost        |
| B. Only a hub inside Azure DevOps      | No backend, no auth of its own, zero cost                                                                                             | Limited to one project; no real approval flow; less to show |

Full analysis, including an option C (hub in ADO + backend on AWS): [ADR 0001](adr/0001-portal-hosting.md). Main reason: the rules of the exception process (separation of duties, immutable audit, expiry) **can only be enforced in a backend**; a hub without a backend runs the logic in the browser, where the user can skip it.

Recommendation: **A**, while also keeping the light hub inside Azure DevOps (trend + "Scan now") for those who do not want to deploy AWS. The portal **reuses the Phase 3 backend**, so it comes after it.

### Key decision: exceptions as formal risk acceptance

Exceptions are **requested, approved and audited in the portal** and applied by the pipeline from the central registry. Summary (detail in [exception-management.md](security/exception-management.md)):

- Types: `false-positive`, `remediation-pending`, `risk-acceptance`.
- Minimum scope (fingerprint), no wildcards; always with an expiry based on severity.
- Approval matrix: `SecurityApprover` for low/medium; `SecurityApprover` + `RiskOwner` for high/critical. Nobody approves their own.
- In Connected mode, the task **verifies** each YAML exception against the central registry: writing it by hand does not work.
- Daily revalidation (CISA KEV, EPSS, CVSS), expiry warnings, automatic closing on remediation, immutable audit.
- Real secrets are never excepted: they are rotated.

## 3. Phases and acceptance criteria

Each phase ends with a working demo and a `vX.Y.0` tag.

### Phase 0 — Foundations (security of the project itself)

- Monorepo with npm workspaces, strict TypeScript, ESLint, Prettier, EditorConfig.
- `LICENSE` (MIT), `SECURITY.md` (how to report vulnerabilities), `CONTRIBUTING.md`, `CODEOWNERS`.
- Initial threat model (`docs/security/threat-model.md`) and ADRs (`docs/adr/`).
- Protection of the `main` branch on GitHub: mandatory PR, mandatory checks, no force-push, signed commits.
- Dependabot (npm, Terraform), GitHub secret scanning and push protection.

**Acceptance:** `npm ci && npm run lint && npm test` passes on a clean checkout; the public repo has the protections on.

### Phase 1 — Extension MVP

1. `packages/core`: normalized severity, SARIF merge, policy engine, exceptions with expiry. Unit tests with real fixtures.
2. Binary installer with pinned version and SHA-256 check, cache with `azure-pipelines-tool-lib`.
3. Runners for Trivy (dependencies) and Checkov (Terraform + Dockerfile).
4. `ShiftGuard@1` task: inputs, `shiftguard.yml`, gate, markdown summary in the build, SARIF as attachment and `CodeAnalysisLogs` artifact.
5. `vss-extension.json` (`vso.build` permission), packaging with `tfx-cli`, private publishing for `contoso`.
6. Findings view in the pipeline ([ARCHITECTURE §4.1](ARCHITECTURE.md#41-how-findings-look-in-the-pipeline)): log with sections, summary on the run page and a "ShiftGuard" tab with gate banner, cards by severity, charts, filters, new vs. existing, suppressed ones visible and a detail panel.
7. `demo/` with its `azure-pipelines.yml`.
8. CI of the extension in Azure DevOps: lint, tests, build, `.vsix`, self-scan with ShiftGuard.

**Acceptance:**

- In `dev.azure.com/contoso/Store`, the demo pipeline fails with `failOnSeverity: high` and passes with `none`.
- The tab shows the same totals as the task log.
- An expired exception blocks the build again.
- Coverage of `packages/core` ≥ 90 %.

### Phase 2 — More scanners and hub

- Gitleaks (secrets) and Opengrep (code and pipeline YAML, [ADR 0006](adr/0006-code-analysis-engine.md)), same runner pattern.
- Catalog frozen at **4 tools** (Trivy, Checkov, Gitleaks, Opengrep) until a new decision. The others evaluated (OSV-Scanner, Syft, Hadolint, Kubescape, kube-linter, gosec, Grype, Dockle, cosign) remain candidates; the CycloneDX SBOM is generated with Trivy, with no new tool.
- Pull request integration: comment with the summary and `shiftguard/gate` _status check_ (**done**, task 1.2.0; Azure Repos only).
- Project hub: trend by repo and severity (from the attachments of recent builds) and a "Scan now" button (`vso.build_execute`, added here and not before) (**done**, 1.4.0, [ADR 0008](adr/0008-hub-build-execute-scope.md)).

- Valuable features with no backend ([§3.1](#31-valuable-features-review-2026-12-21)): training by CWE, scanner freshness, policy simulator in the hub and detection of material changes in PRs (**done**: all of them; in PRs, new/fixed findings against the target branch and `gateOn: new`).

**Acceptance:** the demo detects a fake secret and an insecure code pattern; "Scan now" queues the pipeline without a PAT.

### Phase 3 — AWS

- Terraform: S3 bucket (KMS, versioning, public access block, TLS only), DynamoDB, ingest Lambda, Security Hub, IAM role for the pipeline.
- AWS service connection with **workload identity federation (OIDC)**: the pipeline gets temporary credentials; no stored keys.
- A step after the task uploads the report to S3; the ingest Lambda stores the findings and sends them to Security Hub in ASFF format (`BatchImportFindings`). Decisions in [ADR 0009](adr/0009-aws-ingest.md), guide in [AWS.md](AWS.md).
- Matching with Amazon Inspector for images in ECR (by image digest).

**Acceptance:** `terraform apply` creates everything in minutes and `terraform destroy` removes it with no leftovers; the findings show up in Security Hub; there is no `AWS_ACCESS_KEY_ID` in ADO or in the repo.

### Phase 4 — Web portal

> It is delivered in three parts: **4a** viewing (login, dashboard, pipelines and findings), **4b** exceptions and audit, **4c** automation (expiry, warnings, KEV/EPSS and KPIs). [ADR 0010](adr/0010-portal-identity-and-api.md) changes the login to Cognito, removes API Gateway and the exception PRs, and leaves policies for Phase 5.

- Login with Amazon Cognito and MFA; Entra ID can be federated later.
- Dashboard: posture by project/repo, trend, top rules, mean time to fix.
- Findings explorer with filters and detail.
- Exceptions with the full process of [exception-management.md](security/exception-management.md): typed request, two-level approval matrix, application from the central registry with a check of the approvals in the pipeline, KEV/EPSS revalidation, expiry warnings, accepted risk KPIs.
- Policies per project (blocking severity, tools), also as a PR.
- Link to "Scan now" in the hub, where the user already has their Azure DevOps identity.
- Audit: who did what and when.
- Valuable features ([§3.1](#31-valuable-features-review-2026-12-21)): "where do we use X?" inventory, remediation campaigns, A–F security grade and leaked secrets playbook.

**Acceptance:** a `Developer` user cannot approve exceptions and nobody approves their own (403 proven in tests); an exception added by hand to the YAML without going through the registry does not suppress the finding; the portal gets A+ on securityheaders.com and passes an OWASP ZAP scan with no high findings; e2e tests with Playwright are green.

**Progress:**

- **4a:** built, tested and deployed to a test account. OWASP ZAP passes locally, with no high or medium findings (active scan of the API, signed out and with two roles, 2026-12-27). Still to do: repeat it against the deployed portal and check the login with a real user.
- **4b:** built and tested. Exceptions come only from a central registry ([ADR 0015](adr/0015-central-exceptions.md)): the portal or, with no cloud, the ShiftGuard Governance extension ([ADR 0013](adr/0013-governance-modes.md)). Still to do: [check Governance in a real organization](GOVERNANCE-MODES.md#7-what-has-to-be-checked-in-a-real-organization).
- **4c:** started. The AWS alarms and the budget warn by email, and exceptions warn their owners before they expire and when KEV or EPSS point to more danger (not tried in a real account). An email also arrives when a request waits for somebody or is decided. The portal shows the accepted risk debt and its trend. Still to do: automatic suspension and two KPIs: exceptions closed by remediation and builds stopped by expired exceptions.

### Phase 5 — ShiftGuard Posture + Blueprints (Azure DevOps security)

Detail in [POSTURE.md](POSTURE.md) and [ADR 0004](adr/0004-ado-posture-management.md).

- Read-only collector (no secrets), rule engine in `packages/core/posture`, policy as code with an editor in the portal (through a PR).
- `org-baseline`, CIS Software Supply Chain and OWASP Top 10 CI/CD packs.
- Compliance, drift and evidence dashboards ([METRICS.md §2.6](METRICS.md#26-azure-devops-posture-phase-5)).
- **Blueprints** ([PROVISIONING.md](PROVISIONING.md), [ADR 0005](adr/0005-provisioning-gitops-terraform.md)): self-service of repos, pipelines, environments and permissions from the portal, through PRs to a desired state repo applied with Terraform; standard permission model, access requests and periodic reviews.

**Acceptance:** a branch policy removed from a repo shows up as a finding in less than 24 h (or minutes with audit streaming); relaxing a rule requires an approved exception; a repo created from a blueprint meets 100 % of `org-baseline` from the first minute.

### Phase 6 — Platform extras

Posture remediation with plan and approval, SLSA provenance, DAST as a stage, AI-assisted fix suggestions.

### 3.1 Valuable features (review 2026-12-21)

They come from comparing ShiftGuard with DefectDojo, Dependency-Track, GitHub Advanced Security, Apiiro and OpenSSF Scorecard. Only those that **do not raise the cost** (they use components already planned) and can be demonstrated were taken.

| Feature                     | What it solves                                                                 | How                                                                                                                                                                                | Phase | Effort | Extra cost                               |
| --------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------ | ---------------------------------------- |
| **Training by CWE**         | Whoever gets the finding does not know how to fix it                           | Static map CWE → OWASP Cheat Sheet / ASVS in the finding detail (only `https` links)                                                                                               | 2     | S      | 0                                        |
| **Scanner freshness**       | An old scanner or vulnerability database gives false reassurance               | The task records the version and database age of each scanner; the tab and the hub warn if they are old. No calls to external APIs from the browser                                | 2     | S      | 0                                        |
| **Policy simulator**        | Raising the threshold or enabling a rule without knowing how many builds break | Pure function in `core` that re-evaluates the last N reports (build attachments) with the proposed policy; first in the hub, then in the portal before opening the PR              | 2 → 4 | S      | 0                                        |
| **Material changes in PRs** | Security cannot review every PR                                                | The task classifies the diff (authentication, cryptography, endpoints, network IaC, new dependencies, pipelines) and says so in the PR comment; informational mode at first        | 2 → 4 | M      | 0 (same permission as the PR comment)    |
| **"Where do we use X?"**    | On a zero day (log4j, xz), know in seconds which repos and builds use it       | The CycloneDX SBOM of each build (generated with Trivy) is indexed by `purl` in DynamoDB (only the last build per repo and main branch, to bound size); search in the portal       | 4     | M      | ≈ 0 (fits the DynamoDB free tier, 25 GB) |
| **Remediation campaigns**   | Historical debt does not go down with a gate that only looks at what is new    | Security defines a filter, a date and teams; the portal shows progress and creates work items in bulk                                                                              | 4     | M      | 0                                        |
| **A–F security grade**      | Isolated metrics do not motivate                                               | Formula in `core/metrics`: coverage, out of SLA, open KEV, posture and exception debt; ranking by team, never individual or public                                                 | 4     | S–M    | 0                                        |
| **Leaked secrets playbook** | A secret is not excepted: it is rotated                                        | A Gitleaks finding opens an incident with a checklist (rotate, revoke, purge history, review access), an owner and a short SLA. The credential is never tried against the provider | 4     | S–M    | 0                                        |

**For later** (medium value): personal inbox for the developer (taking care that it is not used to blame), security report per release in Markdown, VEX statuses with OpenVEX export (with the same approval matrix as exceptions), generic SARIF ingest.

**With a cost, only if justified:**

- Ingest of **GitHub Advanced Security for Azure DevOps** alerts: the integration is free, but testing it requires licensing GHAzDO, which is charged per active committer per month (list price in the order of 50 USD adding Secret Protection and Code Security; confirm first). Recommendation: no, unless a real organization already has it.
- **Code → cloud map** (repo → image → exposed service): it reuses Inspector, already counted in the cost; the effort (L) is the real cost. Only a minimal version as a table, in Phase 6.
- A **PDF** report per release would need a headless browser in Lambda (more memory and time); it stays in Markdown.

**Discarded:** automatic update PRs (Dependabot/Renovate already exist), reachability analysis (very expensive per language), validating secrets live (it means using someone else's credentials), approving exceptions from Teams (it takes the decision out of the audited portal), base image recommendations (they require a proprietary database), multi-tenant, individual rankings, export to a SIEM (Security Hub already aggregates).

## 4. Security design

Reference frameworks: **NIST SSDF (SP 800-218)** for the development lifecycle, **OWASP ASVS 5.0 level 2** for the portal and the API, **OWASP Top 10** and **API Security Top 10**, **AWS Foundational Security Best Practices** (Security Hub) for the infrastructure, **SLSA** for the supply chain.

### 4.1 Threat model (STRIDE summary)

| Asset / flow                | Threat                                               | Control                                                                                                                                                       |
| --------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Downloaded scanner binaries | Tampering (malicious binary)                         | Pinned version + SHA-256 in `tools.lock.json`; fails on mismatch; download only over HTTPS from official releases                                             |
| Scanner execution           | Command injection through inputs or `shiftguard.yml` | `ToolRunner` with arguments as an array, never a shell; strict validation with zod; allow list of tools                                                       |
| Generated SARIF             | Untrusted content (messages, paths, URIs)            | The UI never uses `dangerouslySetInnerHTML`; plain text; only `https` links to the repo; size limits; paths with `..` rejected                                |
| `shiftguard.yml`            | Elevation (someone self-approves an exception)       | The file can only make the gate stricter; the task applies only exceptions of the central registry and verifies who approved them; maximum expiry by severity |
| Tab / hub in ADO            | Excess permissions                                   | Only `vso.build` (and `vso.build_execute` in Phase 2); short-lived SDK token; no PAT                                                                          |
| Pipeline → AWS              | Key theft                                            | OIDC with an IAM role restricted by `sub` (org/project/service connection); only `s3:PutObject` permission on one prefix                                      |
| Portal: session             | Token theft (XSS)                                    | **BFF** pattern: tokens only on the server; the browser gets an `HttpOnly`, `Secure`, `SameSite=Strict`, `__Host-` cookie; strict CSP                         |
| Portal: API                 | Improper access (IDOR, BOLA)                         | Per-resource authorization on every endpoint; Cognito roles (`Viewer`, `Developer`, `SecurityApprover`, `RiskOwner`, `Admin`); automated authorization tests  |
| Portal: CSRF                | Unwanted actions                                     | `SameSite=Strict` + anti-CSRF token on mutations + `Origin` check                                                                                             |
| Exceptions                  | Repudiation                                          | Insert-only audit table; IAM with no `DeleteItem/UpdateItem` on it; logs in CloudWatch with retention                                                         |
| Public API                  | Denial of service / cost abuse                       | Only CloudFront can call the Lambda (OAC), size limits; budget alarm with `alert_email`                                                                       |
| Data at rest                | Disclosure                                           | S3 and DynamoDB encrypted with KMS; public access block; CloudFront with OAC (the bucket is never public)                                                     |

The full model, with data flow diagrams and trust boundaries, is written in Phase 0 and reviewed at the end of each phase.

### 4.2 Identity and access

- **Portal users:** Amazon Cognito with MFA, OAuth 2.0 _authorization code_ + PKCE, flow run by the BFF (current IETF recommendation for browser applications). One Cognito group per role. Entra ID can be federated later ([ADR 0010](adr/0010-portal-identity-and-api.md)). Separation of duties: whoever requests an exception cannot approve it.
- **Portal → Azure DevOps:** no connection. The portal only links to Azure DevOps, where each person acts with their own account.
- **Pipeline → AWS:** workload identity federation, no keys.
- **Extension:** SDK token with the permissions of the manifest.
- **Zero static secrets** as a goal. If something unavoidable appears, it goes to AWS Secrets Manager with rotation, never to plain text environment variables or to the repo.

### 4.3 Portal and API (ASVS L2)

- Headers through a CloudFront _response headers policy_: CSP without `unsafe-inline`, HSTS with preload, `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `frame-ancestors 'none'`.
- Validation of all input with zod schemas shared between client and server; responses with generic errors (no traces).
- CORS closed to the portal domain.
- AWS WAF with managed rules as an **option** (`enable_waf = true`), off by default because of cost.
- Structured logs without sensitive data; correlation ID per request.

### 4.4 Infrastructure (AWS + Terraform)

- Terraform remote state in S3 with encryption and native S3 locking; no state in the repo.
- IAM per function: each Lambda with its own least privilege role.
- Security Hub with the AWS FSBP standard enabled: ShiftGuard's own infrastructure is audited.
- `/infra` is scanned with ShiftGuard (Checkov) in the CI: _dogfooding_.
- Cost tags and budget alarm (e.g. 10 USD).
- Everything can be destroyed with `terraform destroy`, except the audit, which is protected on purpose ([AWS.md](AWS.md#remove)).

### 4.5 Supply chain of the project itself

- `package-lock.json` and `npm ci`; no loose ranges in production.
- Pinned versions of pipeline tasks and GitHub actions (by SHA).
- CycloneDX SBOM of the `.vsix` and the portal in each release (generated with Trivy).
- Signing of the `.vsix` / artifacts with Sigstore cosign and provenance attestation.
- OpenSSF Scorecard on the GitHub repo and badge in the README.
- Self-scan: the ShiftGuard CI runs ShiftGuard on itself and fails on `high`.

## 5. Development practices

| Area           | Practice                                                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Branches       | Trunk-based: short branches `feat/…`, `fix/…`, PR to `main`                                                                                         |
| Commits        | Conventional Commits; semantic versioning; generated `CHANGELOG.md`                                                                                 |
| Decisions      | One ADR for each relevant decision (`docs/adr/0001-…md`)                                                                                            |
| Quality        | TS `strict`, ESLint with security rules, Prettier, no `any` in `core`                                                                               |
| Tests          | Pyramid: unit tests (vitest) in `core` ≥ 90 %; runner integration with real binaries in CI; portal e2e with Playwright; authorization tests by role |
| Security in CI | ShiftGuard (Trivy + Checkov + Gitleaks + Opengrep), `npm audit`, CodeQL on GitHub, ZAP baseline against the deployed portal                         |
| Environments   | `dev` (ephemeral, created and destroyed) and `prod` (own account/region), separated by Terraform workspace or folder                                |
| Releases       | Tag → pipeline publishes the `.vsix` to the Marketplace (Marketplace service connection) and deploys the portal                                     |
| Documentation  | README EN/ES, `docs/` with architecture, configuration, security and deployment guide                                                               |

## 6. Repository structure

(Short version; the detailed one is in [ARCHITECTURE.md §13](ARCHITECTURE.md#13-repository-structure).)

```
ShiftGuard/
├─ .github/                 # dependabot, CODEOWNERS, workflows (CodeQL, Scorecard)
├─ packages/core/           # pure domain: Finding, severity, SARIF, policy
├─ tasks/shiftguard/        # ShiftGuard@1 task
├─ ui/                      # tab and hub inside Azure DevOps
├─ services/
│  ├─ api/                  # portal BFF (Lambda)
│  └─ ingest/               # SARIF ingest → DynamoDB + Security Hub
├─ portal/                  # web console (React + Vite)
├─ infra/                   # Terraform (modules + environments)
├─ demo/                    # intentionally vulnerable repo
├─ docs/
│  ├─ PLAN.md
│  ├─ adr/
│  ├─ security/             # threat-model.md, controls.md
│  └─ images/
├─ azure-pipelines.yml      # ShiftGuard CI/CD
├─ shiftguard.yml           # self-scan policy
├─ vss-extension.json
├─ overview.md
├─ SECURITY.md, CONTRIBUTING.md, LICENSE, README.md, README.es.md
```

## 7. Stack and versions (to pin in Phase 0)

| Use        | Package                                                        | Note                                                                         |
| ---------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Task       | `azure-pipelines-task-lib` 5.x, `azure-pipelines-tool-lib` 2.x | `Node20_1` handler                                                           |
| Validation | `zod` 4.x, `yaml` 2.x                                          | `yaml` in safe mode, no custom tags                                          |
| Tests      | `vitest`                                                       |                                                                              |
| Bundle     | `esbuild` (task, Lambdas, ADO UI), `vite` (portal)             |                                                                              |
| Interface  | React 19, `packages/design`, `azure-devops-extension-sdk` 4.x  | [ADR 0011](adr/0011-shared-interface.md)                                     |
| Portal     | Vite 8, TanStack Router and Query, zod                         | Comparison of 10 frameworks in [ADR 0002](adr/0002-portal-frontend-stack.md) |
| Packaging  | `tfx-cli`                                                      |                                                                              |
| IaC        | Terraform ≥ 1.10, AWS provider 6.x                             |                                                                              |

## 8. Estimated monthly cost

Assumptions: `us-east-1` region, demo/portfolio use (a few users, tens of builds per month, less than 1 GB of data), CloudFront domain. Approximate list prices; confirm with the AWS Pricing Calculator before deploying.

| Service                                        | Demo use                                                      | Approx. USD/month |
| ---------------------------------------------- | ------------------------------------------------------------- | ----------------- |
| CloudFront                                     | < 1 GB and < 100 k requests (always free tier: 1 TB and 10 M) | 0                 |
| S3 (portal + SARIF reports + Terraform state)  | < 1 GB                                                        | 0.05              |
| Lambda (4 functions)                           | Within the always free tier (1 M invocations)                 | 0                 |
| DynamoDB on-demand + PITR                      | < 1 GB, few operations                                        | 0.10 – 0.30       |
| KMS (1 customer managed key)                   | 1 USD per key + requests                                      | 1.00              |
| CloudWatch Logs and alarms                     | Within 5 GB free and 10 alarms                                | 0 – 0.50          |
| CloudTrail (management trail)                  | The first one is free                                         | 0                 |
| EventBridge Scheduler, SES, AWS Budgets        | Minimal volumes                                               | 0 – 0.10          |
| ECR                                            | A few demo images                                             | 0.10 – 0.50       |
| **Base subtotal**                              |                                                               | **≈ 1.5 – 3**     |
| Security Hub (FSBP standard + findings ingest) | Small account                                                 | 2 – 8             |
| Amazon Inspector (image scanning in ECR)       | ~0.09 USD per image + rescans                                 | 0.50 – 2          |
| **Total with security services**               |                                                               | **≈ 4 – 13**      |
| AWS WAF (optional)                             | 1 web ACL + managed rules                                     | + 6 – 10          |
| Own domain (optional)                          | Route 53 zone + prorated domain                               | + 1.50            |

Microsoft and GitHub side: **0 USD** (Azure DevOps with its free tier, Marketplace with no publishing cost, public repository on GitHub).

How to keep it low:

- Ephemeral `dev` environment: `terraform destroy` when not in use.
- Security Hub and Inspector are enabled with variables (`enable_security_hub`, `enable_inspector`) only for demos; both have a free trial.
- Budget alarm at 10 USD.
- New AWS accounts get starting credits, which cover several months of this use.

## 9. Risks

| Risk                                                                         | Mitigation                                                                          |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Checkov OSS does not provide severity without an API key                     | Own severity map by rule + configurable default value                               |
| `azure-devops-ui` tied to an old React                                       | Resolved: no longer used ([ADR 0011](adr/0011-shared-interface.md))                 |
| Browser calls to the Azure DevOps REST API may not allow CORS                | The BFF makes those calls from the server (already the design)                      |
| The `contoso` organization uses personal Microsoft accounts and not Entra ID | Resolved: the portal uses Cognito ([ADR 0010](adr/0010-portal-identity-and-api.md)) |
| Cost of Security Hub/Inspector                                               | Enable only for demos and destroy afterwards; documented                            |

## 10. Decisions made

| #   | Decision               | Result                                                                                             |
| --- | ---------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | Where the portal lives | **A. Own portal on AWS** + light hub in ADO ([ADR 0001](adr/0001-portal-hosting.md))               |
| 2   | Portal framework       | **React 19 + Vite, static SPA** ([ADR 0002](adr/0002-portal-frontend-stack.md))                    |
| 3   | Phase order            | 0 → 1 → 2 → 3 → 4                                                                                  |
| 4   | Portal domain          | CloudFront domain at first; optional own domain later (`custom_domain`)                            |
| 5   | Task runtime           | `Node24` handler with `Node20_1` as fallback for old agents ([ADR 0003](adr/0003-node-runtime.md)) |
| 6   | Agents                 | Linux only in the MVP                                                                              |
| 7   | Marketplace publisher  | `jcbherre`                                                                                         |
| 8   | Test organization      | `https://dev.azure.com/contoso/Store`                                                              |
