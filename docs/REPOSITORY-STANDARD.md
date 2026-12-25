# Repository standard and self-service

**English** · [Español](REPOSITORY-STANDARD.es.md)

> **Approved (2026-12-25). Built step by step, see section 6.** It extends [POSTURE.md](POSTURE.md) (what is checked), [PROVISIONING.md](PROVISIONING.md) (how it is created) and [exception-management.md](security/exception-management.md) (how it is approved).

## 1. Which branching strategy a repository uses

**It is declared, and ShiftGuard checks that it is true.** Guessing it from names alone fails: a repository can have a `develop` branch abandoned a year ago.

The declaration goes in `shiftguard.yml`, which already exists and is already reviewed on every pull request:

```yaml
repository:
  branching: gitflow # main-only | gitflow | environments
```

It does not go in the repository name: the strategy can change, and renaming a repository breaks links, clones and pipelines.

### Supported strategies

| Strategy       | Permanent branches      | Short-lived branches start from     | How it reaches production           |
| -------------- | ----------------------- | ----------------------------------- | ----------------------------------- |
| `main-only`    | `main`                  | `main`                              | Pull request to `main`              |
| `gitflow`      | `main`, `develop`       | `develop` (`hotfix/*`, from `main`) | `release/*` or `hotfix/*` to `main` |
| `environments` | `main`, `qa`, `develop` | `develop` (`hotfix/*`, from `main`) | `develop` → `qa` → `main`           |

`main-only` is recommended for new repositories: fewer branches to protect, integrate and keep up to date. Environments are better separated with pipeline stages and approvals than with branches.

### If it is not declared, it is inferred

| Signal                                          | Weight | What it indicates                                                           |
| ----------------------------------------------- | -----: | --------------------------------------------------------------------------- |
| Target of the pull requests of the last 90 days |     40 | All to `main`: `main-only`. To `develop`: `gitflow` or `environments`       |
| Permanent branches with recent activity         |     30 | Active `qa`: `environments`. With no activity in 90 days, it does not count |
| Pull requests between permanent branches        |     20 | `develop` → `qa`: `environments`. `release/*` → `main`: `gitflow`           |
| Names of the short-lived branches               |     10 | `release/*` and `hotfix/*` support `gitflow`                                |

With 70 points or more, the strategy is proposed and the reason explained. With fewer, the repository stays **undetermined** and its owner chooses. An inference never blocks a build: only what is declared is enforced. The weights are a starting point and are tuned with real repositories.

## 2. Names

| What       | Pattern                      | Example                         |
| ---------- | ---------------------------- | ------------------------------- |
| Repository | `{equipo}-{sistema}-{tipo}`  | `pagos-checkout-api`            |
| Feature    | `feature/{ticket}-{resumen}` | `feature/1234-pago-con-tarjeta` |
| Bug fix    | `bugfix/{ticket}-{resumen}`  | `bugfix/1300-redondeo-iva`      |
| Urgent fix | `hotfix/{ticket}-{resumen}`  | `hotfix/1310-caida-login`       |
| Release    | `release/{semver}`           | `release/2.4.0`                 |

Repository types: `api`, `web`, `job`, `lib`, `infra`. All lowercase, with hyphens. Branches created by bots (`dependabot/`, `renovate/`) are outside the rule.

## 3. New rules

| ID        | Rule                                                                     | Severity | Remediable?                    |
| --------- | ------------------------------------------------------------------------ | -------- | ------------------------------ |
| SG-BR-001 | The strategy is declared                                                 | medium   | Yes, with a pull request       |
| SG-BR-002 | The permanent branches of its strategy exist                             | high     | Yes                            |
| SG-BR-003 | **All** permanent branches are protected, not only `main`                | high     | Yes                            |
| SG-BR-004 | There are no extra permanent branches (`master` next to `main`)          | medium   | No: work could be lost         |
| SG-BR-005 | Changes reach `main` only through the path of its strategy               | high     | Yes, with validation in the PR |
| SG-BR-006 | The names of short-lived branches follow the pattern                     | low      | Partly (note)                  |
| SG-BR-007 | There are no short-lived branches without changes for more than 90 days  | low      | No: its owner decides          |
| SG-BR-008 | The default branch is the right one: `main`, or `develop` with `gitflow` | medium   | Yes                            |

Note: Azure DevOps does not validate names with regular expressions. It lets you limit in which folders (`feature/`, `release/`) branches are created; the rest is checked in the pull request.

In the portal, each repository would show its strategy, whether it complies and what is missing, next to its vulnerable code.

## 4. Where the data comes from

| Option                           | What it sees                           | What it needs                                                                          |
| -------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------- |
| **A. The pipeline task** (first) | Only the repositories it already scans | Nothing new: it uses the temporary build token. Reading policies is still to be tested |
| **B. Central collector** (later) | All, including those nobody scans      | A read-only identity in Entra ID, and the organization connected to it                 |

We start with A because it delivers value without new identities. B is needed to find the repositories nobody scans.

## 5. Self-service and administration: where each thing lives

**Everything is managed in the portal. Azure DevOps only has shortcuts.** The hub, where the developer already works, links to the portal with the data filled in. Repeating forms and approvals in two places doubles the security to maintain.

| Who           | What they do in the portal                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------- |
| Developer     | Requests an exception, a repository, a pipeline or an access, and follows its state             |
| Approver      | Sees their queue, compares what was asked with the policy and approves or rejects with a reason |
| Administrator | Manages templates, standards, policies and connections; does not approve risks                  |
| Auditor       | Looks up who asked, who approved and what was created                                           |

All requests share one engine: draft → sent → in review → approved → applied, with expiry and a record that cannot be edited. So a new request type is a form and an approval rule, not another system. **Nobody approves their own request.**

### GitOps for what is created, with the portal as the entry point

| What                                              | Where the truth lives                                 | Why                                                                                |
| ------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Repositories, branches, pipelines and permissions | Git: `ado-platform` repository, with Terraform        | It is reviewed before applying, it can be reverted and manual changes are detected |
| Requests and approvals                            | Portal database                                       | They are a process with states, queues and expiry; Git does not serve for that     |
| Exceptions                                        | Database, and copied to `shiftguard.yml` through a PR | The pipeline reads them from the repository and checks them against the record     |

The person asking fills in a form; they do not need to know Git, YAML or Terraform.

```mermaid
sequenceDiagram
  actor Dev as Developer
  participant P as Portal
  actor Ap as Approver
  participant CI as Platform pipeline
  participant G as Git (ado-platform)
  participant ADO as Azure DevOps

  Dev->>P: requests "pagos-checkout-api", main-only strategy
  P->>P: validates name, team and policy
  Ap->>P: approves
  CI->>P: picks up what was approved (OIDC, no keys)
  CI->>G: saves the definition, with the request number
  CI->>CI: terraform plan, and checks that it only does what was approved
  CI->>ADO: terraform apply: repository, branches, protection and pipeline
  CI->>P: reports the result, with links
```

- **The pipeline picks up; the portal does not push.** If someone compromised the portal, they would find no Azure DevOps credentials.
- **A single approval.** The one in the portal is enough for the normal case. Another review in Git is asked only for what the plan shows outside what was approved, such as deleting something or widening permissions.
- **Every night** Git is compared with Azure DevOps. What was changed by hand shows up as drift in the portal.

This changes what was planned in [PROVISIONING.md](PROVISIONING.md), where the portal opened the pull request with the user's token: today sign-in is through Cognito and that token does not exist. It will be recorded in an ADR when step 3 is built.

## 6. Proposed order

| Step | What it includes                                                          | Depends on                                       |
| ---- | ------------------------------------------------------------------------- | ------------------------------------------------ |
| 1    | **4b:** request engine, exceptions, approval queue and audit              | Current portal                                   |
| 2    | **5a:** branching strategy: declaration, inference, rules and portal view | New version of the extension                     |
| 3    | **5b:** creation of repositories with the standard                        | Steps 1 and 2, and pipeline permission to create |
| 4    | **5c:** central collector, access and remediation                         | Entra ID identity                                |

Steps 1 to 3 add no fixed cost in AWS: they use the same pay-per-use services.
