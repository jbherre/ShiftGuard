# ShiftGuard — Architecture

**English** · [Español](ARCHITECTURE.es.md)

> Companion document to [PLAN.md](PLAN.md). It describes how the whole system works (Phases 1 to 4): components, flows, data, identities, trust boundaries and code structure.
> Exception management has its own document: [security/exception-management.md](security/exception-management.md).

> **Built and planned:** sections 2, 3, 6, 11, 12 and 13 describe what exists today. The others include design for future phases. Where they differ, the [ADRs](README.md#technical-decisions) rule, especially [0010](adr/0010-portal-identity-and-api.md) and [0011](adr/0011-shared-interface.md).

## 0. Operating modes

ShiftGuard works in two modes, so that the extension is useful without deploying anything in AWS:

| Mode           | What it includes                                                                           | Who it is for                      |
| -------------- | ------------------------------------------------------------------------------------------ | ---------------------------------- |
| **Standalone** | Task + tab + hub in Azure DevOps. Exceptions in the central `shiftguard-config` repository | Any Marketplace user               |
| **Connected**  | All of the above + AWS backend + web portal + central registry of exceptions with approval | Teams that want central governance |

The `governance` input of the task says where exceptions come from: `azure-devops` in Standalone mode, `aws` in Connected mode, or `none` (the default), which applies none ([ADR 0015](adr/0015-central-exceptions.md)).

## 1. Context (C4 level 1)

```mermaid
flowchart TB
  dev["👩‍💻 Developer<br/>pushes code, requests exceptions"]
  sec["🛡️ Security team<br/>approves exceptions, defines policies"]
  lead["📊 Lead / CISO<br/>sees posture and accepted risk"]

  sg["<b>ShiftGuard</b><br/>scanning, policy, exceptions,<br/>governance portal"]

  ado["Azure DevOps<br/>repos, pipelines, PRs"]
  cognito["Amazon Cognito<br/>users, MFA and roles"]
  aws["AWS security services<br/>Security Hub, Inspector, ECR"]
  feeds["Public sources<br/>scanner releases, CISA KEV, EPSS"]

  dev --> ado
  dev --> sg
  sec --> sg
  lead --> sg
  sg <--> ado
  sg --> cognito
  sg --> aws
  sg --> feeds
```

## 2. Containers (C4 level 2)

```mermaid
flowchart LR
  subgraph ADO["Azure DevOps"]
    direction TB
    TASK["ShiftGuard@1 task<br/>Node 24"]
    TOOLS["Scanners<br/>Trivy, Checkov, Gitleaks, Opengrep"]
    BUILD[("Build<br/>attached report and SARIF")]
    TAB["Build tab"]
    HUB["Project hub"]
    TASK --> TOOLS
    TASK --> BUILD
    TAB --> BUILD
    HUB --> BUILD
  end

  subgraph AWS["AWS, optional"]
    direction TB
    RPT[("S3 reports")]
    ING["Lambda ingest"]
    DDB[("DynamoDB")]
    SH["Security Hub"]
    API["Lambda api"]
    CF["CloudFront"]
    WEB[("S3 pages")]
    COG["Cognito"]
    RPT -->|event| ING
    ING --> DDB
    ING -->|ASFF| SH
    API --> DDB
    API -->|OIDC with PKCE| COG
    CF --> WEB
    CF -->|/api/*| API
  end

  TASK -->|temporary credentials| RPT
  USER["Browser<br/>React portal"] --> CF
```

The code is split like this:

```mermaid
flowchart TB
  CORE["packages/core<br/>findings, policy, exceptions, fixes"]
  DESIGN["packages/design<br/>components, themes, texts"]
  TASK["tasks/shiftguard"] --> CORE
  INGEST["services/ingest"] --> CORE
  API["services/api"] --> CORE
  DESIGN --> CORE
  UI["ui<br/>tab and hub"] --> DESIGN
  PORTAL["portal"] --> DESIGN
  PORTAL -.->|types only| API
```

`core` does no input or output: the rule that stops a build is the same on the agent, in the browser and in the API.

### Responsibilities

| Container           | Does                                                                                 | Does not                                                   |
| ------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `ShiftGuard@1` task | Installs verified scanners, runs them, normalizes, applies the policy and publishes  | Does not store credentials or approve exceptions           |
| Tab and hub         | Show the build and the project, simulate policies and queue scans                    | Do not call AWS or use a PAT                               |
| `ingest`            | Validates the report, updates the state of each finding and sends it to Security Hub | Does not execute anything from the report content          |
| `api`               | Login, session, permissions and queries                                              | Does not give tokens to the browser or act in Azure DevOps |
| Portal              | Shows all pipelines and simulates fixes                                              | Does not store data, except the language and theme         |

## 3. Deployment in AWS

What each service does, its cost and its capacity: [AWS.md](AWS.md#services-it-uses).

```mermaid
flowchart TB
  OIDC["Azure DevOps OIDC provider"] --> ROLE["Pipeline role<br/>upload reports only"]
  ROLE --> S3R[("S3 reports<br/>90 days")]
  S3R -->|ObjectCreated| ING["Lambda ingest"]
  ING -.->|after 2 retries| DLQ["SQS failures<br/>14 days"]
  ING --> T[("DynamoDB<br/>scans, findings, pipelines, sessions")]
  ING --> SH["Security Hub"]
  CF["CloudFront<br/>CSP, HSTS"] --> S3W[("S3 pages")]
  CF -->|OAC signature| API["Lambda api"]
  API --> T
  API --> SSM["SSM configuration"]
  API --> COG["Cognito<br/>MFA required"]
  KMS["KMS<br/>own key"] -.encrypts.-> S3R
  KMS -.encrypts.-> T
```

- The portal and the API share an origin, so the session cookie is `SameSite=Strict` and CORS is not needed.
- The buckets are never public and the API rejects anything that does not come signed by CloudFront.
- Each Lambda has its own role with the minimum permissions.

## 4. Flow: pipeline run

```mermaid
sequenceDiagram
  autonumber
  participant P as Pipeline
  participant T as ShiftGuard@1
  participant C as Agent cache
  participant GH as Official releases
  participant S as Scanners
  participant A as AWS (Connected)
  participant B as ADO build

  P->>T: inputs (tools, failOnSeverity, governance)
  T->>T: reads and validates shiftguard.yml (zod)
  loop per tool
    T->>C: binary in cache?
    alt it is not
      T->>GH: downloads the pinned version (HTTPS)
      T->>T: verifies SHA-256 from tools.lock.json
      T->>C: saves in cache
    end
    T->>S: runs with arguments in an array (no shell)
    S-->>T: SARIF from the tool
  end
  T->>T: normalizes severity and fingerprints, merges into one SARIF
  opt Connected mode
    T->>A: OIDC → temporary credentials (IAM role)
    T->>A: GET /pipeline/exceptions?repo=… (SigV4)
    A-->>T: approved exceptions in force
  end
  T->>T: applies exceptions → suppressions[] (native SARIF)
  T->>T: evaluates gate: unsuppressed findings ≥ failOnSeverity
  T->>B: shiftguard-sarif attachment + CodeAnalysisLogs artifact + markdown summary
  opt Connected mode
    T->>A: PutObject s3://reports/org/proyecto/repo/buildId.sarif
  end
  T-->>P: Succeeded / SucceededWithIssues / Failed
```

Gate rules:

- `none`: never fails (report-only mode); if there are findings, it ends as _SucceededWithIssues_.
- `medium | high | critical`: fails if there is at least one **unsuppressed** finding with that severity or higher.
- An exception that is expired, revoked or not backed by the registry (Connected mode) ⇒ **does not suppress** and is marked in the log.

### 4.1 How findings look in the pipeline

Findings are shown in four places, from the fastest to the most detailed:

| Place                                  | What it shows                                                                                                           | How it is generated                                       |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| **Task log**                           | Collapsible sections per tool (`##[group]`), table of totals by severity, gate result in color and the effective policy | `console` + ADO logging commands                          |
| **Run summary** (main page of the run) | Card with the gate status, totals with colored badges, top 5 critical/high findings and a link to the tab               | Markdown uploaded with `##vso[task.uploadsummary]`        |
| **"ShiftGuard" tab**                   | The full view (see below)                                                                                               | `ui/` with `packages/design`, reading the attached report |
| **Pull request** (Phase 2)             | Comment with the summary and a _status check_ that blocks the merge                                                     | ADO REST with `System.AccessToken`                        |

![ShiftGuard tab](images/build-tab.png)

- **One row per file and one cell per finding.** What sits left of the post stops the build.
- **Fixes first:** findings are grouped by the change that closes them.
- **New and existing:** in a pull request, what the change introduced is marked, by comparing fingerprints with the target branch.
- **Suppressed ones visible:** they can be filtered by state and show who approved the exception and until when.
- **Accessibility:** severity uses color, shape and text, and everything works with the keyboard.

## 5. Flow: ingestion in AWS

```mermaid
sequenceDiagram
  autonumber
  participant S3 as S3 reports
  participant I as λ ingest
  participant D as DynamoDB
  participant SH as Security Hub
  participant IN as Inspector

  S3->>I: ObjectCreated (report key)
  I->>S3: GetObject (size limit, SARIF schema validation)
  I->>I: converts to the Finding model (packages/core)
  I->>D: upsert scan + findings by fingerprint
  I->>D: findings absent from this scan → "fixed" state
  I->>D: exceptions whose finding disappeared → "closed-remediated"
  I->>SH: BatchImportFindings (ASFF, batches of 100)
  opt the pipeline built an image and pushed it to ECR
    I->>IN: ListFindings by image digest
    I->>D: links Inspector findings to the scan
  end
```

## 6. Flow: portal login

```mermaid
sequenceDiagram
  autonumber
  participant U as Browser
  participant CF as CloudFront
  participant A as Lambda api
  participant C as Cognito
  participant D as DynamoDB sessions

  U->>CF: GET /
  CF-->>U: static pages with a strict CSP
  U->>A: GET /api/auth/login
  A->>A: generates state, nonce and code_verifier (PKCE)
  A-->>U: 302 to Cognito and cookie for the attempt
  U->>C: password and MFA code
  C-->>U: 302 /api/auth/callback with the code
  U->>A: callback
  A->>C: exchanges code and code_verifier
  C-->>A: id_token
  A->>A: validates signature, issuer, audience and nonce, reads the roles
  A->>D: stores the session hash
  A-->>U: __Host- cookie (HttpOnly, Secure, SameSite=Strict)
  Note over U,A: The browser never receives a token and the API discards them
```

On each request, the cookie leads to the session, the session to the roles and the roles to the permission. Requests that change something also require an anti-CSRF header and a valid `Origin`.

## 7. Flow: "Scan now"

```mermaid
sequenceDiagram
  participant U as User
  participant H as ADO hub or Portal
  participant ADO as Azure DevOps REST

  alt from the Hub (inside ADO)
    U->>H: click
    H->>H: SDK.getAccessToken() (scope vso.build_execute)
    H->>ADO: POST /pipelines/{id}/runs
  else from the Portal
    U->>H: click
    H->>H: api-bff gets an OBO token for Azure DevOps
    H->>ADO: POST /pipelines/{id}/runs (with the user's identity)
  end
  ADO-->>U: run queued (if the user has permission in ADO)
```

In both cases it acts **with the user's identity**: ShiftGuard never has more permissions than the person who clicks.

## 8. Identities and permissions

| Identity            | Where                          | Permissions                                                                                                            | Credential                                                                    |
| ------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Portal user         | Entra ID                       | Application role: `Viewer`, `Developer`, `SecurityApprover`, `RiskOwner`, `Admin`                                      | Interactive login + MFA                                                       |
| Extension (tab/hub) | Azure DevOps                   | `vso.build` (Phase 1), `vso.build_execute` (Phase 2)                                                                   | SDK token, short-lived                                                        |
| Pipeline            | IAM role `shiftguard-pipeline` | `s3:PutObject` on `reports/<org>/<proyecto>/*`; `execute-api:Invoke` on `GET /pipeline/*`                              | OIDC workload identity federation, `sub` restricted to the service connection |
| `api-bff`           | IAM                            | DynamoDB CRUD on its tables; `audit` only `PutItem`; `kms:Decrypt/Encrypt`                                             | Execution role                                                                |
| `api-bff` → Entra   | Confidential app registration  | OBO to Azure DevOps                                                                                                    | Federated credential (preferred) or certificate in Secrets Manager            |
| `ingest`            | IAM                            | `s3:GetObject` on reports; DynamoDB write; `securityhub:BatchImportFindings`; `inspector2:ListFindings`                | Execution role                                                                |
| `scheduler`         | IAM                            | DynamoDB read of requests and its own table of notices; Cognito `ListUsersInGroup`; `ses:SendEmail` only as the sender | Execution role                                                                |

### Portal role matrix

| Action                       | Viewer | Developer | SecurityApprover |     RiskOwner      | Admin |
| ---------------------------- | :----: | :-------: | :--------------: | :----------------: | :---: |
| View dashboard and findings  |   ✔    |     ✔     |        ✔         |         ✔          |   ✔   |
| Request an exception         |        |     ✔     |        ✔         |                    |       |
| Approve low/medium exception |        |           |        ✔         |                    |       |
| Approve high exception       |        |           |     ✔ (1st)      |      ✔ (2nd)       |       |
| Approve critical exception   |        |           |     ✔ (1st)      | ✔ (2nd, mandatory) |       |
| Revoke exception             |        |           |        ✔         |         ✔          |       |
| Edit policies                |        |           |                  |                    |   ✔   |
| View audit                   |        |           |        ✔         |         ✔          |   ✔   |

Nobody can approve their own request. `Admin` manages the platform but does **not** approve risks (separation of duties).

## 9. Trust boundaries

```mermaid
flowchart LR
  subgraph Z0["Zone 0 · Untrusted"]
    SRC["Repository code"]
    SARIF["Scanner output"]
    BROWSER["User's browser"]
  end
  subgraph Z1["Zone 1 · Build agent (ephemeral)"]
    TASK["ShiftGuard@1"]
  end
  subgraph Z2["Zone 2 · AWS edge"]
    CF["CloudFront / WAF"]
    APIGW["API Gateway"]
  end
  subgraph Z3["Zone 3 · AWS logic and data"]
    L["Lambdas"]
    D[("DynamoDB / S3")]
  end
  subgraph Z4["Zone 4 · Identity providers"]
    ENTRA["Entra ID"]
    ADOID["Azure DevOps OIDC issuer"]
  end

  SRC -->|"① scanned, never executed"| TASK
  SARIF -->|"② validated and sanitized"| TASK
  TASK -->|"③ SigV4 with temporary credentials"| APIGW
  BROWSER -->|"④ session cookie + CSRF"| CF
  CF --> APIGW --> L --> D
  ADOID -.->|"⑤ federated trust"| TASK
  ENTRA -.->|"⑥ tokens validated in the BFF"| L
```

Each numbered arrow that crosses a zone has controls in the [threat model](PLAN.md#41-threat-model-stride-summary).

## 10. Data model

Separate DynamoDB tables per entity (easier to explain and to limit with IAM than a single table). All on-demand, with KMS encryption and PITR.

```mermaid
erDiagram
  REPOSITORY ||--o{ SCAN : has
  SCAN ||--o{ FINDING_OCCURRENCE : produces
  FINDING ||--o{ FINDING_OCCURRENCE : appears_in
  REPOSITORY ||--o{ FINDING : accumulates
  FINDING ||--o| EXCEPTION : covered_by
  EXCEPTION ||--o{ APPROVAL : requires
  EXCEPTION ||--o{ AUDIT_EVENT : records
  POLICY ||--o{ REPOSITORY : applies_to

  REPOSITORY {
    string repoId PK "org/proyecto/repo"
    string defaultBranch
    string owningTeam
    string criticality "tier-1..3"
    bool internetFacing
  }
  SCAN {
    string scanId PK
    string repoId
    string buildId
    string commit
    string branch
    datetime startedAt
    map totals "by severity"
    string gateResult
    string sarifS3Key
  }
  FINDING {
    string fingerprint PK "stable across scans"
    string repoId
    string tool
    string ruleId
    string severity
    string cve "optional"
    float epss "optional"
    bool kev
    string file
    int line
    string status "open | suppressed | fixed"
    datetime firstSeen
    datetime lastSeen
  }
  EXCEPTION {
    string exceptionId PK "EXC-2026-0001"
    string repoId
    string scopeType "fingerprint | rule+path | package+version"
    string scopeValue
    string type "false-positive | risk-acceptance | remediation-pending"
    string status "see state machine"
    string severityAtRequest
    string justification
    string compensatingControls
    string remediationPlan
    string ticketUrl
    string requestedBy
    datetime expiresAt
    int renewals
    string prUrl
  }
  APPROVAL {
    string exceptionId PK
    int level "1 or 2"
    string approver
    string decision "approved | rejected | changes-requested"
    string comment
    datetime at
  }
  AUDIT_EVENT {
    string eventId PK
    string actor
    string action
    string target
    map before
    map after
    datetime at
    string requestId
  }
  POLICY {
    string scope PK "org | proyecto | repo"
    string failOnSeverity
    list tools
    map maxExceptionDays
  }
```

## 11. Portal API (`/api`)

| Method | Path                            | Requires              | Returns                                                |
| ------ | ------------------------------- | --------------------- | ------------------------------------------------------ |
| GET    | `/auth/login`, `/auth/callback` | —                     | Start and end of the login                             |
| GET    | `/auth/me`                      | Session               | Email, roles and anti-CSRF token                       |
| POST   | `/auth/logout`                  | Session and anti-CSRF | Address to sign out of Cognito                         |
| GET    | `/overview`                     | Any role              | Lanes, fixes, trend, times and those close to expiring |
| GET    | `/pipelines`                    | Any role              | Pipelines with their latest result                     |
| GET    | `/pipeline`                     | Any role              | One pipeline and its fixes                             |
| GET    | `/scans`                        | Any role              | Scans of a pipeline                                    |
| GET    | `/findings`                     | Any role              | Findings with filters, grouped by fix or in pages      |
| GET    | `/finding`                      | Any role              | One finding with its details                           |

The types come from `services/api` and the portal imports them: if one changes, the other stops compiling. The exception and audit routes arrive with delivery 4b.

## 12. Portal: screens

```mermaid
flowchart LR
  LOGIN["Login"] --> HOME["Overview<br/>lanes, fixes,<br/>trend and due dates"]
  HOME --> LIST["Pipelines"]
  LIST --> ONE["One pipeline<br/>fixes and latest scans"]
  HOME --> FIND["Findings<br/>filters in the address"]
  FIND --> PANEL["Finding panel<br/>how to fix it"]
  ONE --> PANEL
  FIND -.-> NEXT["4b: exceptions and audit"]
```

Guide with images: [PORTAL.md](PORTAL.md).

## 13. Repository structure

```text
ShiftGuard/
├─ packages/
│  ├─ core/        # pure domain: SARIF, severity, policy, exceptions, fixes, metrics
│  ├─ design/      # shared interface: components, themes, motion, texts
│  └─ updater/     # bot that updates the scanners
├─ tasks/shiftguard/   # ShiftGuard@1 task
├─ ui/             # build tab and hub
├─ portal/
│  ├─ src/         # pages, routes and API client
│  ├─ dev/         # local API with sample data
│  ├─ e2e/         # browser and accessibility tests
│  └─ screenshots/ # images of this documentation
├─ services/
│  ├─ ingest/      # report → DynamoDB and Security Hub
│  └─ api/         # login, permissions and queries
├─ infra/          # Terraform: storage, ingest, identity, api, portal…
├─ demo/           # intentionally vulnerable application
├─ design/         # approved interface prototype
└─ docs/
```

## 14. ShiftGuard CI/CD

```mermaid
flowchart LR
  PR["PR to main"] --> V["Validate<br/>lint · typecheck · tests<br/>core coverage ≥ 90 %"]
  V --> SEC["Security<br/>ShiftGuard on itself<br/>npm audit · terraform validate"]
  SEC --> BLD["Build<br/>esbuild task, Lambdas and UI<br/>vite portal"]
  BLD --> PKG["Package<br/>tfx → .vsix<br/>CycloneDX SBOM"]
  PKG --> MAIN{"main?"}
  MAIN -->|yes| DEV["Deploy dev<br/>terraform apply<br/>private vsix"]
  DEV --> E2E["E2E Playwright<br/>ZAP baseline"]
  E2E --> TAG{"tag vX.Y.Z?"}
  TAG -->|yes| APPR["Manual approval<br/>(environment prod)"]
  APPR --> PROD["Marketplace + prod<br/>cosign signature + provenance"]
```
