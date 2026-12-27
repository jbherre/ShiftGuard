# Cybersecurity exception management in ShiftGuard

**English** · [Español](exception-management.es.md)

> An exception **is not an "ignore"**: it is a **formal risk acceptance**, limited in scope and in time, approved by someone with the authority to accept that risk and audited end to end.

> **Built (delivery 4b):** request per finding, approval in one or two levels, changes, rejection, withdrawal, revocation, renewals and audit. The task checks the approvals since version 1.6 ([ADR 0013](../adr/0013-governance-modes.md)). **Built (4c):** emails about each decision, expiry and KEV/EPSS. **Pending:** automatic suspension, the KEV limits of §4 and two metrics of §9. Where this document and [ADR 0012](../adr/0012-request-engine.md) differ, the ADR prevails.

## 1. Reference frameworks

| Framework                                                  | What it requires and how ShiftGuard covers it                                                      |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| ISO/IEC 27001:2022, clauses 6.1.3 and 8.3 (risk treatment) | The accepted risk must have an owner and an approval: approvers per level and the `RiskOwner` role |
| NIST SP 800-53 rev. 5: CA-5 (POA&M), RA-3, RA-5, PM-4      | Remediation plan with a date and follow-up; periodic revalidation                                  |
| NIST CSF 2.0: GV.RM, ID.RA-06                              | Risk responses decided, documented and communicated                                                |
| NIST SSDF (SP 800-218): RV.2                               | Analyze and prioritize each vulnerability before deciding to accept it                             |
| OWASP SAMM: Implementation → Defect Management             | Registry, metrics and fix SLA                                                                      |
| PCI DSS 4.0, req. 6.3.1 / 12.10                            | Risk-based classification and documented compensating controls                                     |
| CISA BOD 22-01 (KEV)                                       | Actively exploited vulnerabilities are not accepted without escalation                             |

## 2. Principles (best practices)

1. **Minimum scope.** An exception covers _one_ specific finding (fingerprint) or, at most, rule + path or package + version. **Wildcards are forbidden** (`*`, a whole rule across the repo). That way, a new occurrence of the same problem blocks again.
2. **Always with an expiry.** There are no permanent exceptions. The maximum duration depends on severity (§4), and on expiry the finding blocks the build again automatically.
3. **Separation of duties.** Whoever requests does not approve. `Admin` administers the platform but does not accept risks. `high` and `critical` require two approvers with different roles.
4. **Authority rises with risk.** The higher the severity, the higher the hierarchical level of the approver (matrix §4).
5. **Typed justification.** Each request declares a type (§3) with different mandatory fields. Free text is fine, but not only free text.
6. **Explicit compensating controls.** To accept a real risk you have to say what mitigates it in the meantime (WAF, segmentation, feature flag turned off, etc.).
7. **Remediation plan with owner and date.** Every exception that is not a false positive links to a ticket (Azure Boards) with a person responsible.
8. **Automatic revalidation.** If the context changes (the CVSS goes up, the CVE enters CISA KEV, the EPSS exceeds a threshold, the repo becomes exposed to the internet), the exception is suspended and goes back to approval.
9. **Automatic closure on remediation.** If the finding disappears from the scan, the exception moves to `closed-remediated`.
10. **Limited renewals.** At most 2 renewals; the third escalates to the next approval level.
11. **Transparency.** The suppressed finding **does not disappear**: it stays in the SARIF with `suppressions[]` and is visible in the tab, the portal and Security Hub (`Workflow.Status = SUPPRESSED`).
12. **Immutable audit.** Every state change is recorded in an insert-only table, with actor, date, before/after and request ID.
13. **Integrity in the pipeline.** The task applies only the exceptions of the central registry and **verifies** who approved each one. An exception written by hand in the `shiftguard.yml` of a repository suppresses nothing.
14. **Periodic review.** Every quarter, the `RiskOwner`s receive the list of active exceptions to reconfirm them (_attestation_).
15. **Measure the debt.** The number of exceptions and their age are visible KPIs, not a secret.

## 3. Exception types

| Type                  | When                                                                                  | Extra mandatory fields                                                      | Maximum duration                                               |
| --------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `false-positive`      | The scanner is wrong: the code is not vulnerable                                      | Technical evidence (why it does not apply); validation by the security team | 365 days (revalidated if the rule version or the code changes) |
| `remediation-pending` | It is real, it will be fixed, but it does not fit in this sprint or there is no patch | Ticket, person responsible, target date                                     | By severity (§4)                                               |
| `risk-acceptance`     | It is real and the business decides to take it on                                     | Business impact, compensating controls, `RiskOwner`                         | By severity (§4), always with a 2nd approver                   |

Cases that **cannot be excepted**:

- **Exposed secrets** (Gitleaks): only `false-positive`. If the secret is real, the only way out is to rotate it and remove it; it is not accepted.
- **CVE in CISA KEV with `critical` severity**: requires `RiskOwner` and a maximum duration of 7 days.

## 4. Approval and duration matrix

| Severity       | Level 1 approver                          | Level 2 approver        | Max. duration `remediation-pending` | Max. duration `risk-acceptance` |
| -------------- | ----------------------------------------- | ----------------------- | ----------------------------------- | ------------------------------- |
| low            | `SecurityApprover` (or security champion) | —                       | 180 days                            | 365 days                        |
| medium         | `SecurityApprover`                        | —                       | 90 days                             | 180 days                        |
| high           | `SecurityApprover`                        | `RiskOwner`             | 30 days                             | 90 days                         |
| critical       | `SecurityApprover`                        | `RiskOwner` (mandatory) | 14 days                             | 30 days                         |
| critical + KEV | `SecurityApprover`                        | `RiskOwner`             | 7 days                              | Not allowed                     |

All values are configured by policy (`maxExceptionDays`) and the platform **never allows a repo to exceed** the maximum of the organization policy.

## 5. Lifecycle

```mermaid
stateDiagram-v2
  [*] --> Draft: Developer creates
  Draft --> Submitted: submit
  Submitted --> UnderReview: approver takes it
  UnderReview --> ChangesRequested: requests changes
  ChangesRequested --> Submitted: requester fixes
  UnderReview --> Rejected: rejects
  UnderReview --> AwaitingSecondApproval: approves level 1 (high/critical)
  AwaitingSecondApproval --> Rejected: RiskOwner rejects
  UnderReview --> Approved: approves (low/medium)
  AwaitingSecondApproval --> Approved: RiskOwner approves
  Approved --> Active: the next scan applies it
  Active --> ExpiringSoon: ≤ 14 days left
  ExpiringSoon --> Submitted: request renewal
  ExpiringSoon --> Expired: expires
  Active --> Suspended: context change (KEV, CVSS, EPSS, exposure)
  Suspended --> UnderReview: revalidation
  Active --> Revoked: approver revokes
  Active --> ClosedRemediated: the finding disappears
  ExpiringSoon --> ClosedRemediated: the finding disappears
  Expired --> [*]
  Revoked --> [*]
  Rejected --> [*]
  ClosedRemediated --> [*]
```

States that **suppress** in the pipeline: only `Active` and `ExpiringSoon`. All the others leave the finding blocking according to the policy.

## 6. Complete end-to-end flow

```mermaid
sequenceDiagram
  autonumber
  actor Dev as Developer
  participant Tab as ADO tab
  participant Por as Portal
  participant API as api-bff
  participant Reg as Registry (DynamoDB)
  actor Sec as SecurityApprover
  actor Risk as RiskOwner
  participant ADO as Azure DevOps (Repo/PR)
  participant Task as ShiftGuard@1
  participant Sch as scheduler

  Dev->>Tab: sees a high finding that blocks the build
  Tab->>Por: "Request an exception" (deep link with fingerprint)
  Dev->>Por: fills in type, justification, controls, ticket, date
  Por->>API: POST /exceptions
  API->>API: validates schema, scope without wildcards, duration ≤ maximum
  API->>Reg: creates EXC-2026-0042 (Submitted) + audit event
  API-->>Sec: notification (email / Teams)
  Sec->>Por: reviews evidence and risk
  Por->>API: POST /exceptions/EXC-2026-0042/decision (approve, level 1)
  API->>API: verifies role and that Sec ≠ requester
  API->>Reg: AwaitingSecondApproval
  API-->>Risk: notification
  Risk->>Por: approves level 2
  API->>Reg: Approved
  Reg->>Reg: publishes it for the pipelines
  Dev->>ADO: re-runs the pipeline
  Task->>Reg: reads the approved exceptions of this repository
  Reg-->>Task: EXC-2026-0042, fingerprint X, and who approved it
  Task->>Task: suppresses finding X (suppressions[] with justification)
  Task-->>Dev: green build, finding visible as "suppressed"
  loop daily
    Sch->>Reg: expiries, KEV, EPSS, remediated findings
    Sch-->>Dev: notice 14/7/1 days before expiry
  end
```

## 7. Where they are kept

Never in the repository that they are about: whoever writes the code could approve their own. There are two central registries ([GOVERNANCE-MODES.md](../GOVERNANCE-MODES.md)):

| Registry                       | Who proves the approval                                          | How it reaches the pipeline                                             |
| ------------------------------ | ---------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `shiftguard-config` repository | The votes of the pull request, which only Azure DevOps can write | The task reads the repository on every scan                             |
| AWS                            | The audit table, which only the API writes                       | A Lambda publishes the approved ones and an earlier step downloads them |

- The task checks on every scan how many approvals the severity **of the scan** needs, not the one that the request declares.
- The `exceptions` of `shiftguard.yml` are ignored, and the log says so.
- Without a registry, no exception applies.

## 8. Notifications

| Event                                    | Recipient                            | Channel                          |
| ---------------------------------------- | ------------------------------------ | -------------------------------- |
| Request created                          | Approvers of the corresponding level | Email (SES) and/or Teams webhook |
| Changes requested / rejection / approval | Requester                            | Same                             |
| Expires in 14, 7 and 1 days              | Requester + ticket owner             | Same                             |
| Expired / suspended / revoked            | Requester + approvers                | Same                             |
| Quarterly review                         | `RiskOwner`                          | Email with summary               |

This table already works by email ([how to turn it on](../AWS.md#exception-emails)), except for the suspension and the quarterly review. An email also arrives when the vulnerability enters CISA KEV or its EPSS reaches 10 %, but the exception **is not suspended on its own**: a person decides. The ticket owner does not get them: it is a name, not an address. Teams is pending.

Messages do not include sensitive details of the finding: only the ID and a link to the portal (which requires login).

## 9. Metrics (KPIs in the portal)

In **Exceptions → Accepted risk** ([definitions](../METRICS.md)). Closing by remediation and the expired ones that blocked builds are still missing.

- Active exceptions by severity, type, team and repo.
- Average age and 90th percentile.
- % of exceptions renewed vs. closed by remediation.
- Expired exceptions that blocked builds (shows that the process works).
- Average approval time (security team SLA: e.g. 2 business days).
- "Accepted risk debt": severity-weighted sum of active exceptions.

## 10. Technical controls that enforce the process

| Control                                                 | Where it is implemented                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------ |
| Validation of scope (no wildcards) and maximum duration | `packages/core/exceptions` (shared by API and task)                      |
| Separation of duties and approval matrix                | `api-bff/authz` + automated tests per role                               |
| Integrity verification in the pipeline                  | `tasks/shiftguard/src/connected/exceptions-client.ts`                    |
| Audit immutability                                      | IAM: `api-bff` only `PutItem` on `audit`; PITR enabled                   |
| KEV/EPSS revalidation and expiries                      | `services/scheduler` (daily EventBridge)                                 |
| Exceptions out of the reach of the repository           | Central registry, and the check of the task on every scan                |
| External traceability                                   | Security Hub `Workflow.Status = SUPPRESSED` + note with the exception ID |
