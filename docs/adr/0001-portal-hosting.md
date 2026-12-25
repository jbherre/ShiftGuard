# ADR 0001 — Where the governance portal lives

**English** · [Español](0001-portal-hosting.es.md)

- Status: **accepted** (2026-12-21)
- Date: 2026-12-21

## Context

ShiftGuard needs an interface to manage security posture, policies and, above all, an **exception workflow with separation of duties, expiry dates, daily revalidation and an immutable audit trail** (see [exception-management.md](../security/exception-management.md)).

The real question is not "AWS or Azure DevOps" but **where the rules are enforced**. A security rule only counts if it is applied in a component the user does not control.

## Options

### A. Own portal on AWS (SPA + BFF + DynamoDB)

Standalone web UI, login with Entra ID, serverless backend that enforces all the rules.

### B. Only a hub inside Azure DevOps (no backend)

UI as an extension contribution. Data from build attachments and the ADO _Extension Data Service_.

### C. Hub in Azure DevOps + backend on AWS

UI inside ADO; the UI calls an API on AWS and authenticates with the extension _app token_ (`SDK.getAppToken()`), which the backend validates with the extension secret/certificate.

## Analysis

| Criterion                                             | A. AWS portal                           | B. Hub only                                                                                                                       | C. Hub + backend                                      |
| ----------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Enforce separation of duties**                      | ✔ on the server                         | ✘ the logic runs in the browser; any user can call the Extension Data Service REST API with their own token and skip the controls | ✔ on the server                                       |
| **Immutable audit trail**                             | ✔ IAM allows only `PutItem`             | ✘ any user of the extension can modify Extension Data Service documents                                                           | ✔                                                     |
| **Scheduled tasks** (expiry, CISA KEV, notifications) | ✔ EventBridge                           | ✘ code only runs when someone opens the page                                                                                      | ✔                                                     |
| **Long-term history**                                 | ✔ DynamoDB/S3                           | ✘ depends on build attachments, which the retention policy deletes                                                                | ✔                                                     |
| **View across several ADO organizations**             | ✔                                       | ✘ one organization                                                                                                                | Partial (one UI per organization)                     |
| **Cloud data** (Security Hub, Inspector/ECR)          | ✔                                       | ✘                                                                                                                                 | ✔                                                     |
| **Users without ADO** (CISO, auditor, RiskOwner)      | ✔ only Entra ID                         | ✘ they need ADO access                                                                                                            | ✘                                                     |
| **Secrets to keep**                                   | None (federated credential) or one cert | None                                                                                                                              | The extension signing secret, shared with the backend |
| **Attack surface**                                    | Larger: login, public API               | Minimal                                                                                                                           | Medium                                                |
| **Effort and cost**                                   | High; 1–3 USD/month                     | Low; 0 USD                                                                                                                        | Medium                                                |
| **Portfolio value**                                   | Very high: AppSec + cloud + IAM         | Medium                                                                                                                            | High                                                  |

## Decision

**A, plus a light hub inside ADO (B) for the quick view and "Scan now"**:

- The rules of the exception process **can only be enforced in a backend**: option B is ruled out for governance.
- Between A and C, A wins because risk approvers (CISO, auditors) are not necessarily in ADO, because it can add several organizations, and because it does not require keeping the extension signing secret.
- The hub stays because it is what any Marketplace user gets without deploying anything (Standalone mode).

## Consequences

- Authentication, session and API have to be designed and defended (mitigated with the BFF pattern, ASVS L2 and authorization tests).
- A small AWS cost appears, controlled with a budget and `terraform destroy`.
- If the portal is wanted inside ADO in the future, option C is a natural evolution: the backend already exists and only the way of authenticating changes.
