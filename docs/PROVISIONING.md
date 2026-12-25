# ShiftGuard Blueprints — Repos, pipelines and permissions that are born secure

**English** · [Español](PROVISIONING.es.md)

> Approved in [ADR 0005](adr/0005-provisioning-gitops-terraform.md). Complements [POSTURE.md](POSTURE.md):
> **Blueprints** makes new things comply with the policies from birth; **Posture** detects what stops complying with them.

## 1. What it solves

Today, creating a repo in Azure DevOps usually ends with:

- No branch policies.
- A pipeline copied from another project.
- Permissions granted by hand.
- No security scanning.

With Blueprints, a developer asks for **"a Node API service for the Payments team"** and gets, in minutes and without tickets, everything configured to the standard:

| What gets created  | Configured like this                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Repository         | Name following the convention, README, `.gitignore`, `CODEOWNERS`, `shiftguard.yml`, `SECURITY.md`                 |
| Branch policies    | Those of the `org-baseline` pack (reviewers, vote reset, build validation, required reviewers for sensitive paths) |
| Pipeline           | YAML that **extends the ShiftGuard required template** (scan, gate, SBOM)                                          |
| Environments       | `dev` without approval; `prod` with approvals, _branch control_ and a required template check                      |
| Service connection | Only with workload identity federation, limited to the project, with approval for production                       |
| Permissions        | Standard group model (see §4) linked to Entra ID groups                                                            |
| Tracking           | Area in Azure Boards and repo metadata (owning team, criticality, internet exposure) for metrics                   |

## 2. How it works: GitOps with Terraform on Azure DevOps

```mermaid
sequenceDiagram
  autonumber
  actor Dev as Developer
  participant P as ShiftGuard Portal
  participant API as api-bff
  participant G as "ado-platform" repo (desired state)
  participant CI as Platform pipeline (Terraform)
  actor Owner as Platform / security owner
  participant ADO as Azure DevOps

  Dev->>P: chooses blueprint "node-api", team, criticality
  P->>API: POST /provisioning/requests
  API->>API: validates against policies (name, team, criticality, quota)
  API->>G: opens PR with the repo definition (user's token)
  G->>CI: the PR triggers terraform plan
  CI-->>G: comments the plan (what will be created)
  Owner->>G: approves the PR (required if criticality is high or it asks for prod)
  G->>CI: merge → terraform apply (identity with scoped permissions, no secrets)
  CI->>ADO: creates repo, policies, pipeline, environments, permissions
  CI->>API: notifies the result
  API->>API: Posture verifies the new resource (must comply 100%)
  API-->>Dev: ready, with links
```

**Why this way:**

- **The desired state of Azure DevOps lives in Git.** It can be reviewed, versioned and audited, and reverting is a `git revert`.
- **Terraform** (official `microsoft/azuredevops` provider) already knows how to create repos, policies, pipelines, environments, checks, groups and permissions. We do not reinvent an orchestrator.
- **The plan before applying** shows exactly what will change. It is the same _plan → approval → apply_ pattern that posture remediation uses.
- **Drift detection for free:** a `terraform plan` scheduled every night shows whether someone changed something by hand. That feeds the POS-2 metric.
- **The portal has no write permissions on ADO.** It only opens PRs with the user's identity. The one that writes is the platform pipeline, with a federated and limited identity, behind approval.

## 3. Blueprints as code

```yaml
# blueprints/node-api.yml
version: 1
blueprint: node-api
description: HTTP service in Node.js with deployment to AWS
inputs:
  name: { pattern: '^[a-z][a-z0-9-]{2,40}$' }
  team: { from: teams }
  criticality: { enum: [tier-1, tier-2, tier-3] }
  internetFacing: { type: boolean }
repository:
  namingConvention: '{team}-{name}'
  template: templates/node-api # initial files
  defaultBranch: main
policies:
  pack: org-baseline
  overrides:
    tier-1:
      minReviewers: 2
      failOnSeverity: high
    tier-3:
      minReviewers: 1
      failOnSeverity: critical
pipeline:
  extends: shiftguard-templates/secure-node.yml@v1
environments:
  - name: dev
  - name: prod
    approvals: { groups: ['{team}-leads'], minApprovers: 1 }
    checks: [requiredTemplate, branchControl]
permissions:
  model: standard-v1
approvalRequired:
  when: "criticality == 'tier-1' || internetFacing"
```

Blueprints are also policy as code. Creating or changing a blueprint goes through a PR reviewed by the platform and security teams.

## 4. Permissions: standard model

| Group per repo/project | Linked to               | Can                                 | Cannot                                         |
| ---------------------- | ----------------------- | ----------------------------------- | ---------------------------------------------- |
| `{team}-readers`       | Entra group of the area | Read code, see builds               | Contribute                                     |
| `{team}-contributors`  | Entra group of the team | Branches, PRs, run pipelines        | Bypass policies, _force push_, delete the repo |
| `{team}-maintainers`   | Tech leads              | Manage branches, approve PRs        | Change permissions or security policies        |
| `{team}-leads`         | Leads                   | Approve deployments to prod         | Edit protected pipelines without a PR          |
| `platform-admins`      | Platform team           | Administer (only through Terraform) | Permanent interactive access                   |

Best practices included:

- **Permissions by group, never by person.** Membership is managed by Entra ID, which is the single source of identities.
- **Access requests from the portal:** you ask to join a group, the repo owner approves it and it is recorded in the audit. It is implemented as a PR to the desired state, or with Entra _access packages_ if the organization has the license.
- **Just-in-time (JIT) administrator access:** no standing administrators. With Entra PIM if there is a license; if not, with temporary elevation through a PR that expires on its own.
- **Periodic access reviews:** every quarter the owners confirm who is still in their groups. What is not confirmed is removed, and feeds the identity metric.
- **Detection:** the Posture SG-IAM rules find permissions granted by hand to people, too many administrators, broken inheritance and inactive accounts.

## 5. Scenarios it detects (in combination with Posture)

| Scenario                                              | How it is detected                                           | What happens                                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Repo created by hand, outside Blueprints              | Posture inventory: repo with no definition in `ado-platform` | "Unmanaged resource" finding + option to **adopt it** (import to Terraform via PR) |
| Someone removed a branch policy                       | Posture (SG-REPO-001) + nightly `terraform plan` with drift  | Finding + automatic PR that restores the desired state                             |
| Production pipeline that does not extend the template | SG-PIPE-003 + _Required template_ check                      | The check blocks the deployment and the finding appears                            |
| Permission granted directly to a person               | SG-IAM                                                       | Finding; the fix is to move it to a group                                          |
| Service connection with a secret                      | SG-SC-002                                                    | Finding + guide to migrate to workload identity federation                         |
| Tier-1 repo with `failOnSeverity: none`               | Blueprint policy versus `shiftguard.yml`                     | Finding; relaxing requires an approved exception                                   |

## 6. Security of this feature

| Risk                                                   | Control                                                                                                                                            |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Theft of the identity that creates resources in ADO    | It lives only in the platform pipeline, federated (no secrets), limited to the permissions Terraform needs and behind an environment with approval |
| Someone uses Blueprints to give themselves permissions | Every permission change is a PR to the desired state, with CODEOWNERS from the security team; nobody approves their own request                    |
| A malicious or faulty blueprint                        | Blueprints are versioned and reviewed; the Terraform plan is shown before applying; Posture validates each newly created resource                  |
| The Terraform state exposes data                       | Encrypted remote backend (S3 + KMS) with access only for the platform pipeline; no secrets in the state (WIF)                                      |
