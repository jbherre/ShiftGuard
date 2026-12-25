# ShiftGuard — Technologies

**English** · [Español](TECH-STACK.es.md)

Versions current as of December 2026. They are pinned exactly in the `package.json` files and in `tools.lock.json`, and Dependabot updates them.

## Languages and runtime

| Technology      | Version                            | Where                          | Why                                                                                                                                      |
| --------------- | ---------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript      | 6.0                                | All the code                   | Strict typing; one language for task, UI, backend and portal. 6.0 is used and not 7.x because `typescript-eslint` does not support 7 yet |
| Node.js         | 24 LTS (fallback 20 in the task)   | Task, Lambdas, tooling         | Node 20 is no longer supported ([ADR 0003](adr/0003-node-runtime.md))                                                                    |
| HCL (Terraform) | Terraform ≥ 1.10, AWS provider 6.x | `infra/`                       | Infrastructure as code, easy to create and destroy                                                                                       |
| YAML            | —                                  | Pipelines and `shiftguard.yml` | Native format of Azure Pipelines                                                                                                         |

## Scanners (Phases 1 and 2)

| Tool                   | What it detects                               | Output |
| ---------------------- | --------------------------------------------- | ------ |
| Trivy (Aqua Security)  | Vulnerabilities in dependencies and images    | SARIF  |
| Checkov (Prisma Cloud) | Misconfigurations in Terraform and Dockerfile | SARIF  |
| Gitleaks               | Secrets in the code                           | SARIF  |
| Semgrep CE             | Insecure patterns in the code                 | SARIF  |

## Pipeline task (`tasks/shiftguard`)

| Library                        | Use                                                                          |
| ------------------------------ | ---------------------------------------------------------------------------- |
| `azure-pipelines-task-lib` 5.x | Inputs, safe process execution (`ToolRunner`), logging commands, attachments |
| `azure-pipelines-tool-lib` 2.x | Download and caching of binaries                                             |
| `zod` 4.x                      | Validation of `shiftguard.yml` and of the SARIF                              |
| `yaml` 2.x                     | Safe YAML parsing                                                            |
| `esbuild`                      | Bundles the task into a single file (no `node_modules` in the `.vsix`)       |
| AWS SDK v3 (Phase 3)           | Upload to S3 and signed calls to the API                                     |

## Interface (`packages/design`) — see [ADR 0011](adr/0011-shared-interface.md)

Shared by the portal, the build tab and the hub.

| Technology                 | Use                                                               |
| -------------------------- | ----------------------------------------------------------------- |
| React 19                   | Own components, no visual library                                 |
| CSS with variables         | Light and dark themes, and the Azure DevOps look in the extension |
| Own SVG                    | Gate, trend and other charts                                      |
| Web Animations API         | Motion without libraries                                          |
| i18next                    | Spanish and English                                               |
| Archivo and JetBrains Mono | Fonts, served from the portal itself                              |

## Azure DevOps extension (`ui/`)

| Library                                                         | Use                                        |
| --------------------------------------------------------------- | ------------------------------------------ |
| `azure-devops-extension-sdk` 5.x + `azure-devops-extension-api` | Build context, short-lived token, ADO REST |
| esbuild                                                         | One file per view                          |
| `tfx-cli`                                                       | Packaging and publishing of the `.vsix`    |

## AWS backend (`services/`, Phase 3–4)

| Service                         | Use                                                        |
| ------------------------------- | ---------------------------------------------------------- |
| AWS Lambda (`nodejs24.x`)       | `ingest` and `api`; `scheduler` in delivery 4c             |
| Cognito                         | Portal users, MFA and roles                                |
| DynamoDB (on-demand)            | Scans, findings, pipelines and sessions                    |
| S3                              | SARIF reports, portal static files, Terraform state        |
| CloudFront (+ optional WAF)     | Portal entry point, security headers                       |
| KMS                             | Encryption of reports and tables                           |
| EventBridge Scheduler           | Expirations, KEV/EPSS revalidation, notices                |
| SES / Teams webhook             | Notifications                                              |
| Security Hub (ASFF)             | Centralized findings + audit of the account itself (FSBP)  |
| Amazon Inspector + ECR          | Container image vulnerabilities                            |
| IAM OIDC provider               | Pipeline → AWS without keys (workload identity federation) |
| CloudWatch, CloudTrail, Budgets | Observability, audit and cost control                      |

## Web portal (`portal/`, Phase 4) — see [ADR 0002](adr/0002-portal-frontend-stack.md)

| Library              | Use                                                   |
| -------------------- | ----------------------------------------------------- |
| Vite 8               | Static site, no page server                           |
| TanStack Router      | Routes and filters in the address, validated with zod |
| TanStack Query       | Server data and cache                                 |
| `@shiftguard/design` | The whole interface                                   |

## Identity

| Technology                   | Use                                                                                                      |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| Amazon Cognito               | Portal login (OIDC + PKCE), MFA and one group per role ([ADR 0010](adr/0010-portal-identity-and-api.md)) |
| Workload identity federation | Azure DevOps → AWS, without secrets                                                                      |
| ADO SDK token                | Tab and hub, without a PAT                                                                               |

## Project quality, testing and security

| Tool                                                       | Use                                 |
| ---------------------------------------------------------- | ----------------------------------- |
| ESLint 10 + `typescript-eslint` + `eslint-plugin-security` | Strict and security rules           |
| Prettier                                                   | Formatting                          |
| Vitest 5 + V8 coverage                                     | Unit tests (≥ 90 % in `core`)       |
| Testing Library, Playwright, axe-core                      | UI, e2e and accessibility tests     |
| OWASP ZAP (baseline)                                       | DAST against the deployed portal    |
| CodeQL                                                     | SAST of our own code on GitHub      |
| OpenSSF Scorecard                                          | Supply chain health of the repo     |
| Dependabot                                                 | Updates of dependencies and actions |
| Trivy (CycloneDX SBOM) + Sigstore cosign                   | SBOM and artifact signing           |
| ShiftGuard                                                 | Scans itself in CI (_dogfooding_)   |

## CI/CD and platform

| Technology                | Use                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------ |
| GitHub                    | Public code, PRs, CodeQL, Scorecard, Dependabot                                      |
| GitHub Actions            | Fast verification of each PR (lint, types, tests)                                    |
| Azure Pipelines           | Build of the `.vsix`, self-scan, deployment to AWS and publishing to the Marketplace |
| Visual Studio Marketplace | Distribution of the extension (publisher `jcbherre`)                                 |
