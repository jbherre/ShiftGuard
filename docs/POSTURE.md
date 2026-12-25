# ShiftGuard Posture — Security of the Azure DevOps platform

**English** · [Español](POSTURE.es.md)

> Scope extension approved in [ADR 0004](adr/0004-ado-posture-management.md).
> Goal: ShiftGuard should not only scan the **code** that goes through the pipelines, but also verify
> and govern the **configuration of Azure DevOps** itself: organization, projects, repos, pipelines,
> connections, permissions and extensions. It is the half of DevSecOps that almost nobody reviews.

## 1. Why

A repository without vulnerabilities is of little use if:

- Anyone can _push_ directly to `main` without review.
- A pipeline can use the production connection without approval.
- A service connection holds a secret that has not been rotated for two years.
- There are 15 collection administrators and half of them are inactive accounts.
- The security pipeline can be removed from the YAML and nobody finds out.

This is **software supply chain security** (CIS Software Supply Chain Security Guide, OWASP Top 10 CI/CD Security Risks, SLSA) applied to Azure DevOps.

## 2. How it works

```mermaid
flowchart LR
  subgraph Policy["Policy as code"]
    PACK["YAML policy packs<br/>rules, parameters, scope, mode"]
  end
  subgraph AWS["ShiftGuard backend"]
    COL["λ posture-collector<br/>ADO inventory (read-only)"]
    EVAL["Evaluation engine<br/>packages/core/posture"]
    REM["λ posture-remediator<br/>(optional, with approval)"]
    DB[("DynamoDB<br/>inventory, findings,<br/>exceptions, audit")]
  end
  ADO["Azure DevOps REST<br/>org · projects · repos · pipelines<br/>connections · permissions · extensions"]
  AUD["ADO auditing<br/>(event streaming)"]
  PORTAL["Portal<br/>compliance, exceptions,<br/>policy editor"]

  PACK --> EVAL
  COL -->|auditor identity, no secrets| ADO
  COL --> EVAL --> DB
  AUD -->|change detected| COL
  PORTAL --> DB
  PORTAL -->|"PR to the policy repo"| PACK
  DB --> REM
  REM -->|"plan → approval → apply"| ADO
```

1. **Collector (read-only):** every night, and when ADO auditing reports a change, it takes a normalized inventory of the organization.
2. **Evaluation engine:** pure functions in `packages/core/posture` that apply the rules to the inventory. It is the same pattern as code scanning, so it reuses findings, severity, exceptions and gate.
3. **Posture findings:** they enter the same flow as code findings. They appear in the portal, go through the exception process with approval and go to Security Hub.
4. **Remediation (optional and explicit):** for rules that allow it, the platform generates a **plan** of the change (like `terraform plan`), an approver authorizes it and another, separate identity applies it. Everything is recorded in the audit.

## 3. Defining and managing the rules

The rules live as code in a policy repository (GitOps). The portal is an **editor** that opens PRs on that repository; it never changes rules "on the fly".

```yaml
# policies/org-baseline.yml
version: 1
pack: org-baseline
rules:
  - id: SG-REPO-001 # branch policy on the default branch
    enabled: true
    severity: high
    mode: enforce # audit | enforce
    scope:
      projects: ['*']
      repositories:
        exclude: ['sandbox-*']
    params:
      minReviewers: 2
      resetOnPush: true
      creatorVoteCounts: false
      requireBuildValidation: true

  - id: SG-SC-002 # service connections without secrets
    severity: critical
    mode: audit
    params:
      allowedAuthSchemes: [WorkloadIdentityFederation, ManagedServiceIdentity]
```

- **Modes:** `audit` (report only), `enforce` (reports, and if the rule allows it proposes the fix and blocks the pipelines that depend on it).
- **Inheritance:** organization → project → repo. A lower level can **tighten**, but not **relax**: relaxing is an exception and goes through approval.
- **Included packs:** `org-baseline` (recommended minimum), `cis-supply-chain` (mapping to CIS) and `owasp-cicd-top10`.

## 4. Initial rule catalog

| Family                       | ID          | Rule                                                                                          | Risk it covers               | Remediable?           |
| ---------------------------- | ----------- | --------------------------------------------------------------------------------------------- | ---------------------------- | --------------------- |
| **Organization**             | SG-ORG-001  | Third-party OAuth app access disabled                                                         | Token theft through apps     | Yes                   |
|                              | SG-ORG-002  | Public projects not allowed                                                                   | Code exposure                | Yes                   |
|                              | SG-ORG-003  | Auditing enabled and streaming to a SIEM                                                      | Lack of traceability         | No (manual)           |
|                              | SG-ORG-004  | PAT restrictions: no global or full-scope PATs, maximum lifetime ≤ 30 days                    | Long-lived credentials       | No (Entra)            |
|                              | SG-ORG-005  | Organization connected to Entra ID with conditional access/MFA                                | Accounts without MFA         | No (manual)           |
|                              | SG-ORG-006  | External guest access controlled                                                              | Ungoverned access            | Yes                   |
| **Identity and permissions** | SG-IAM-001  | Maximum N collection / project administrators                                                 | Excess privileges            | No                    |
|                              | SG-IAM-002  | Users inactive > 90 days have no access                                                       | Orphaned accounts            | No                    |
|                              | SG-IAM-003  | Nobody outside a group can manage permissions                                                 | Privilege escalation         | No                    |
| **Repositories**             | SG-REPO-001 | Branch policy on the default branch (reviewers, vote reset, the author does not self-approve) | Unreviewed changes           | Yes                   |
|                              | SG-REPO-002 | Required build validation with ShiftGuard on PRs                                              | Unscanned code               | Yes                   |
|                              | SG-REPO-003 | Required reviewers for `shiftguard.yml`, pipelines and IaC                                    | Self-approval of exceptions  | Yes                   |
|                              | SG-REPO-004 | No _force push_ or bypass-policies permission for contributors                                | History rewriting            | Yes                   |
|                              | SG-REPO-005 | Secret scanning / push protection enabled (GHAzDO)                                            | Secrets in code              | Yes                   |
| **Pipelines**                | SG-PIPE-001 | YAML pipelines only; classic pipeline creation disabled                                       | Unversioned changes          | Yes                   |
|                              | SG-PIPE-002 | Job token scope limited to the current project                                                | Lateral movement             | Yes                   |
|                              | SG-PIPE-003 | Production pipelines extend the ShiftGuard **required template**                              | Skipping the scan            | Yes (check)           |
|                              | SG-PIPE-004 | "Settable at queue time" variables restricted                                                 | Parameter injection          | Yes                   |
|                              | SG-PIPE-005 | Protected resources not open to "all pipelines"                                               | Misuse of resources          | Yes                   |
| **Service connections**      | SG-SC-001   | Require approval or _branch control_ if they point to production                              | Unauthorized deployments     | Yes                   |
|                              | SG-SC-002   | Use workload identity federation (no secrets)                                                 | Long-lived secrets           | No (guided migration) |
|                              | SG-SC-003   | Not shared with all projects                                                                  | Lateral movement             | Yes                   |
| **Environments**             | SG-ENV-001  | `prod*` environments with approvals and checks                                                | Uncontrolled deployments     | Yes                   |
| **Library**                  | SG-LIB-001  | Variable groups with secrets linked to Key Vault                                              | Scattered secrets            | No                    |
| **Agents**                   | SG-AGT-001  | Self-hosted pools not shared between critical and non-critical projects                       | Contamination between builds | No                    |
| **Extensions**               | SG-EXT-001  | Installed extensions with high-risk scopes reviewed                                           | Malicious extensions         | No                    |
| **Artifacts**                | SG-ART-001  | Feeds with controlled upstreams (no _dependency confusion_)                                   | Spoofed packages             | No                    |

Each rule comes with: description, why it matters, how to fix it by hand, mapping to frameworks (CIS SSC, OWASP CI/CD, NIST SSDF, ISO 27001 A.8) and whether it is auto-remediable.

## 5. Security of this feature (it is the most sensitive part of ShiftGuard)

| Risk                                                               | Control                                                                                                                                                           |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The collector identity is stolen and used to change ADO            | **Read-only** identity ("ShiftGuard Auditors" group with read permissions); no secrets: AWS → Entra federation                                                    |
| Remediation becomes a back door                                    | **Separate** write identity, disabled by default; each change requires plan + approval from a different role + audit; scope limited to rules marked as remediable |
| Changing rules to relax controls without anyone noticing           | Rules in a repo with PR and CODEOWNERS; relaxing = exception with approval                                                                                        |
| The inventory exposes sensitive information about the organization | KMS encryption, only the portal with RBAC reads it; secret values are not stored, only metadata                                                                   |
| Undocumented ADO APIs change                                       | Collectors isolated by family, with contract tests and controlled degradation (a rule becomes "not evaluable", it does not fail everything)                       |

## 6. What else the platform can do

Ordered by value and effort. Items marked with ⭐ have high impact for the portfolio.

| Capability                                     | What it adds                                                                                                                                                                                             | Where it lives                   | Suggested phase |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------------- |
| ⭐ **Security scanning of pipeline YAML**      | Own rules for `azure-pipelines.yml`: unpinned tasks, `curl \| bash`, scripts that print secrets, `persistCredentials`, templates from untrusted repos. Equivalent to what zizmor does for GitHub Actions | Task (no backend)                | 2               |
| ⭐ **Required pipeline template**              | ShiftGuard publishes an `extends:` template and the _Required template_ check guarantees that production pipelines use it. Scanning stops being optional                                                 | Template repo + rule SG-PIPE-003 | 2               |
| **PR: comment and status check**               | The developer sees the new findings in their PR                                                                                                                                                          | Task                             | 2               |
| **SBOM and licenses**                          | CycloneDX SBOM for each build; banned license policy (GPL in closed products, etc.)                                                                                                                      | Task (Trivy)                     | 2               |
| ⭐ **Automatic work items**                    | Critical/high findings create work items in Azure Boards with an SLA, and they close on their own once fixed                                                                                             | Backend                          | 4               |
| **Prioritization by real risk**                | EPSS, CISA KEV, repo criticality and internet exposure decide what to fix first                                                                                                                          | Core + scheduler                 | 3–4             |
| **Images: scanning, signing and verification** | Trivy on the built image, signing with cosign and verification before deploying                                                                                                                          | Task + template                  | 3               |
| **SLSA provenance**                            | Attestations of how each artifact was built                                                                                                                                                              | Template                         | 5               |
| **DAST (ZAP) as a stage**                      | Dynamic scanning of the test environment                                                                                                                                                                 | Template                         | 5               |
| ⭐ **Compliance and evidence**                 | Dashboards by framework (ISO 27001, SOC 2, PCI DSS, CIS) and evidence export for audits                                                                                                                  | Portal                           | 5               |
| **Metrics**                                    | MTTR by severity, exception debt, scan coverage, team ranking                                                                                                                                            | Portal                           | 4               |
| **Notifications**                              | Teams and email for new findings, expirations and posture changes                                                                                                                                        | Backend                          | 4               |
| **AI-assisted fix suggestions**                | Explanation of the finding and a proposed fix PR (always reviewed by humans)                                                                                                                             | Backend                          | 6 (optional)    |

## 7. Fit within the phases

| Phase | Content                                                                                                                                        |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Extension MVP (in progress)                                                                                                                    |
| 2     | Gitleaks, Semgrep, hub; **pipeline YAML scanning, required template, PR, SBOM/licenses**                                                       |
| 3     | AWS backend, Security Hub, Inspector, OIDC                                                                                                     |
| 4     | Portal: findings, exceptions, metrics, notifications, work items                                                                               |
| **5** | **ShiftGuard Posture:** collector, rule engine, `org-baseline` / CIS / OWASP CI-CD packs, policy editor in the portal, compliance and evidence |
| **6** | Remediation with plan and approval, SLSA provenance, DAST, AI assistance                                                                       |

YAML scanning and the required template are moved up to Phase 2 because they need no backend and add a lot of value from the start.
