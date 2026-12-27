# ShiftGuard — Metrics and measurements

**English** · [Español](METRICS.es.md)

> A DevSecOps program that is not measured cannot be improved or defended in front of management.
> Each metric has an **exact definition, formula, source, aggregation level and suggested target**,
> so that two people looking at the same dashboard reach the same number.
> References: OWASP SAMM (Implementation → Defect Management), NIST SSDF (RV.1–RV.3), DORA metrics.

## 1. Principles

1. **Definitions versioned in code:** the formulas live in `packages/core/metrics` (pure functions with tests). The portal, the reports and the exports use the same implementation.
2. **History, not snapshots of the moment:** each finding stores `firstSeen`, `lastSeen`, `fixedAt` and `reopenedAt`. This way, fix time and trends can be calculated regardless of when someone looked at the dashboard.
3. **Daily snapshots:** the `scheduler` calculates the metrics once a day per repo, project, team and organization, and stores them in the `metrics_daily` table. The dashboards read snapshots, they do not recalculate millions of rows.
4. **Actionable:** each metric has an owner and an associated action when it goes off target. Vanity metrics ("total findings found") do not go on the main dashboard.
5. **No blame:** per-team metrics are there to prioritize help, not to punish.

## 2. Catalog

### 2.1 Exposure (how much risk do we have today?)

| ID    | Metric                                        | Formula                                                       | Suggested target                |
| ----- | --------------------------------------------- | ------------------------------------------------------------- | ------------------------------- |
| EXP-1 | Open findings by severity                     | Findings in `open` state (not suppressed) grouped by severity | Critical = 0                    |
| EXP-2 | Weighted risk score                           | Σ open × weight (critical 10, high 5, medium 2, low 0.5)      | Downward trend month over month |
| EXP-3 | Actively exploited vulnerabilities still open | Open findings whose CVE is in CISA KEV                        | 0                               |
| EXP-4 | Age of what is open                           | p50 / p90 of `today − firstSeen` by severity                  | p90 of criticals < 7 days       |
| EXP-5 | Repos with open criticals                     | % of repos with ≥ 1 open critical                             | < 5%                            |

### 2.2 Remediation (how fast do we respond?)

| ID    | Metric           | Formula                                                             | Suggested target                                           |
| ----- | ---------------- | ------------------------------------------------------------------- | ---------------------------------------------------------- |
| REM-1 | MTTR by severity | Mean and p90 of `fixedAt − firstSeen` for those fixed in the period | Critical ≤ 7 d · High ≤ 30 d · Medium ≤ 90 d · Low ≤ 180 d |
| REM-2 | SLA compliance   | Fixed within SLA ÷ fixed in the period                              | ≥ 90%                                                      |
| REM-3 | Out of SLA       | Open findings whose age exceeds the SLA for their severity          | 0 criticals                                                |
| REM-4 | Burn-down        | New vs. fixed per week                                              | Fixed ≥ new                                                |
| REM-5 | Reopen rate      | Reopened ÷ fixed (the finding comes back after disappearing)        | < 5%                                                       |

### 2.3 Prevention or _shift-left_ (do we stop it before it arrives?)

| ID    | Metric                     | Formula                                                                            | Suggested target                         |
| ----- | -------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------- |
| PRE-1 | Early detection            | Findings first detected in a PR ÷ total new findings                               | ≥ 70%                                    |
| PRE-2 | Findings introduced per PR | New ones (by fingerprint) attributed to PRs, per 100 PRs                           | Downward trend                           |
| PRE-3 | Gate block rate            | Runs with a `failed` gate ÷ runs                                                   | Stable; if it rises a lot, review policy |
| PRE-4 | Time to unblock            | From the first `failed` of a branch to the next `passed`                           | p50 < 1 day                              |
| PRE-5 | Escape to production       | Findings Inspector finds in ECR that the pipeline did not see ÷ Inspector findings | < 10%                                    |

### 2.4 Coverage (are we looking at everything?)

| ID    | Metric            | Formula                                                                                      | Suggested target |
| ----- | ----------------- | -------------------------------------------------------------------------------------------- | ---------------- |
| COV-1 | Scanned repos     | Repos with at least one scan in 30 days ÷ active repos                                       | ≥ 95%            |
| COV-2 | Scan freshness    | Days since the last scan of the default branch (p90)                                         | ≤ 7 days         |
| COV-3 | Required template | Production pipelines that extend the ShiftGuard template ÷ production pipelines              | 100%             |
| COV-4 | Coverage by tool  | % of repos with each applicable scanner active (e.g., repos with Terraform that run Checkov) | ≥ 95%            |
| COV-5 | Report-only repos | Repos with `failOnSeverity: none` ÷ repos                                                    | Downward trend   |

### 2.5 Accepted risk (exceptions)

| ID    | Metric                    | Formula                                                               | Suggested target                               |
| ----- | ------------------------- | --------------------------------------------------------------------- | ---------------------------------------------- |
| EXC-1 | Active exceptions         | By severity, type, team                                               | Visible; no fixed target                       |
| EXC-2 | Accepted risk debt        | Σ active exceptions × severity weight                                 | Downward trend                                 |
| EXC-3 | Age and renewals          | p90 of age; % renewed                                                 | < 20% renewed                                  |
| EXC-4 | Resolution by remediation | Exceptions closed because the finding disappeared ÷ closed exceptions | ≥ 60%                                          |
| EXC-5 | Approval time             | From `Submitted` to decision                                          | p50 ≤ 2 business days                          |
| EXC-6 | False positives per rule  | `false-positive` exceptions grouped by rule                           | The 5 rules with most FPs are reviewed monthly |

The portal shows EXC-1, 2, 3, 5 and 6 in **Exceptions → Accepted risk** (`packages/core/src/requests/metrics.ts`). They are calculated on the spot from the requests, which keep their history, so the 90-day trend needs no daily copies. A renewed finding counts once, and it is as old as its first approval. Exceptions are grouped by repository, because it is not known yet which team owns each one. EXC-4 is pending.

### 2.6 Azure DevOps posture (Phase 5)

| ID    | Metric                  | Formula                                                                         | Suggested target              |
| ----- | ----------------------- | ------------------------------------------------------------------------------- | ----------------------------- |
| POS-1 | Compliance score        | Rules that comply ÷ evaluable rules, weighted by severity, per project and pack | ≥ 90% in `org-baseline`       |
| POS-2 | Drift                   | Changes that break a rule, per week                                             | Downward trend                |
| POS-3 | Time to comply again    | From when the drift is detected until it is fixed                               | p50 < 3 days                  |
| POS-4 | Compliance by framework | % of controls met for CIS SSC, OWASP CI/CD, etc.                                | According to the target audit |

### 2.7 Pipeline performance (how much does security cost?)

| ID     | Metric        | Formula                                          | Suggested target            |
| ------ | ------------- | ------------------------------------------------ | --------------------------- |
| PERF-1 | Scan duration | p50 / p95 of the task duration, by tool          | p95 < 5 min                 |
| PERF-2 | Tool failures | Runs with any failed scanner ÷ runs              | < 1%                        |
| PERF-3 | Cache hits    | Runs that reused binaries and the Trivy database | ≥ 80% on self-hosted agents |

### 2.8 ShiftGuard platform health (operational SLOs)

| ID    | Metric                  | Source                                                    | SLO             |
| ----- | ----------------------- | --------------------------------------------------------- | --------------- |
| OPS-1 | Portal API availability | CloudWatch (CloudFront 5xx)                               | 99.5% monthly   |
| OPS-2 | Ingestion latency       | From the SARIF `PutObject` until findings are in DynamoDB | p95 < 2 min     |
| OPS-3 | Lambda errors           | CloudWatch                                                | < 0.5%          |
| OPS-4 | Monthly cost            | AWS Budgets / Cost Explorer                               | ≤ 10 USD (demo) |

## 3. How they are calculated

```mermaid
flowchart LR
  RUN["Pipeline run<br/>report.json + SARIF"] --> ING["λ ingest"]
  POST["Posture collector"] --> ING
  ING --> HIST[("findings<br/>firstSeen · lastSeen · fixedAt")]
  ING --> SCANS[("scans<br/>duration · gate · tools")]
  EXC[("exceptions + audit")] --> SCH
  HIST --> SCH["λ daily scheduler<br/>packages/core/metrics"]
  SCANS --> SCH
  SCH --> MD[("metrics_daily<br/>repo · project · team · org")]
  MD --> PORTAL["Portal: dashboards and trends"]
  MD --> CSV["CSV export / evidence"]
  SCH --> CW["CloudWatch: OPS metrics"]
```

- **Finding life cycle:** a finding moves to `fixed` when a scan of the **same branch and tool** no longer reports it (by fingerprint). If it appears again, it is recorded as a reopening.
- **PR attribution:** the PR scan (source branch) is compared with the target branch. What appears in the PR and not in the target is "introduced by the PR".
- **Aggregation by team:** it comes from the repo metadata (`owningTeam`), editable in the portal.

## 4. What can be measured in each phase

| Phase | Available metrics                                                                                                              |
| ----- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1     | Per run: totals by severity, blocking, suppressed, excluded, duration by tool, gate status (already included in `report.json`) |
| 2     | Trends in the ADO hub from recent builds: EXP-1, PRE-3, PERF-1, new vs. pre-existing in PRs (PRE-2)                            |
| 3     | Full history in AWS: EXP-\*, REM-\*, PRE-\*, COV-1/2, PERF-\*, OPS-\*                                                          |
| 4     | Portal: all of the above + EXC-\*, dashboards by team, export                                                                  |
| 5     | POS-\*, COV-3 and compliance by framework                                                                                      |

## 5. Portal dashboards

| Dashboard             | Audience         | Main metrics                                                      |
| --------------------- | ---------------- | ----------------------------------------------------------------- |
| **Executive**         | CISO, management | EXP-2, EXP-3, REM-2, EXC-2, POS-1 and their quarterly trend       |
| **Security (AppSec)** | Security team    | EXP-1/4, REM-1/3, EXC-5/6, PRE-5, POS-2                           |
| **Development team**  | Tech leads       | Their repos: open, out of SLA, PRE-2/4, their expiring exceptions |
| **Platform**          | DevOps           | COV-\*, PERF-\*, OPS-\*                                           |
