# Findings in AWS Security Hub

**English** · [Español](AWS.es.md)

Optional. Each build of the main branch uploads its report to S3 with temporary credentials (OIDC); a Lambda validates it, stores the state in DynamoDB and imports the findings into Security Hub. Decisions: [ADR 0009](adr/0009-aws-ingest.md).

```mermaid
flowchart LR
  P["Pipeline<br/>ShiftGuard@1"] -->|OIDC| STS["STS<br/>temporary credentials"]
  P -->|PutObject| S3["S3 reports/"]
  S3 --> L["Lambda ingest"]
  L --> D[("DynamoDB")]
  L --> H["Security Hub"]
  L -.->|after 2 retries| Q["SQS failures"]
```

## Services it uses

| Service             | What it is for here                                                               | State         |
| ------------------- | --------------------------------------------------------------------------------- | ------------- |
| IAM and STS         | The pipeline gets temporary credentials that only allow uploading reports         | Ingest        |
| S3                  | Keeps the reports for 90 days and the Terraform state                             | Ingest        |
| Lambda `ingest`     | Validates each report and updates which findings remain, were fixed or came back  | Ingest        |
| DynamoDB            | Scans and findings; with the portal, also pipelines, sessions, requests and audit | Ingest/portal |
| Security Hub        | Shows the findings next to the others in the account                              | Ingest        |
| SQS                 | Keeps the reports that failed for 14 days                                         | Ingest        |
| KMS                 | Encrypts reports and tables with a dedicated key that rotates                     | Ingest        |
| CloudWatch Logs     | Lambda logs, 30 days                                                              | Ingest        |
| CloudFront          | Only entry point of the portal: HTTPS, security headers and cache                 | Portal        |
| S3 (pages)          | Portal files; only CloudFront can read them                                       | Portal        |
| Lambda `api`        | Session, permissions and queries                                                  | Portal        |
| Cognito             | Users, password, mandatory MFA and one group per role                             | Portal        |
| SSM Parameter Store | API configuration, without secrets                                                | Portal        |
| Lambda `audit`      | Copies each audit change to the protected bucket                                  | Portal        |
| S3 (audit)          | Copy with Object Lock: it cannot be changed or deleted for a year                 | Portal        |
| Lambda `registry`   | Publishes the approved exceptions to S3, without emails, for the pipeline to read | Portal        |
| CloudWatch Alarms   | Warn if something was not processed or copied, or if someone changed it           | Ingest/portal |
| SNS and Budgets     | Send the alarms and the spending warning by email                                 | Optional      |
| Inspector           | Scans container images in ECR                                                     | Off           |

`terraform apply` creates both parts. The portal also needs [step 5](#5-publish-the-portal).

```mermaid
flowchart LR
  U["Browser"] --> CF["CloudFront"]
  CF --> W["S3 pages"]
  CF -->|"/api/*, signed request"| A["Lambda api"]
  U -->|"password and MFA"| C["Cognito"]
  A -->|"exchanges the code"| C
  A --> D[("DynamoDB")]
  A --> P["SSM configuration"]
```

## Capacity

Nobody has run a load test yet. These figures are an estimate.

CloudFront, S3, Cognito and DynamoDB (on demand) scale on their own. The limit is Lambda: a new account may have **10 concurrent executions**, shared by `ingest` and `api`.

| If each request takes | Requests per second with 10 executions | People using the portal at once\* |
| --------------------- | -------------------------------------: | --------------------------------: |
| 200 ms                |                                     50 |                         about 500 |
| 500 ms                |                                     20 |                         about 200 |

\* Assuming one request every 10 seconds per person.

- **To grow:** ask AWS to raise the concurrent executions limit. The request has no cost; the extra usage does.
- **Next limit:** the API reads all the findings to answer. With many thousands it will take longer, and precomputed summaries will have to be stored.

## Requirements

- An AWS account and a profile with administration permissions **on that account**.
- Terraform 1.10 or later and Node 24.
- In Azure DevOps: ShiftGuard 1.5.0 or later and [AWS Toolkit for Azure DevOps](https://marketplace.visualstudio.com/items?itemName=AmazonWebServices.aws-vsts-tools) 1.15 or later.

## 1. Deploy

The organization GUID is at `https://dev.azure.com/<organization>/_apis/connectionData`, field `instanceId`. Open it in a browser signed in to that organization. Do not infer it from other identifiers and do not validate it with `vstoken.dev.azure.com/<GUID>/.well-known/openid-configuration`: it answers to any GUID. If it is wrong, the upload step fails with `Could not assume role`, and its log shows the real issuer (`OIDC Token generated: issuer`).

```bash
export AWS_PROFILE=<profile>
npm ci
npm run build -w @shiftguard/ingest
npm run build -w @shiftguard/api
npm run build -w @shiftguard/audit
npm run build -w @shiftguard/registry
npm run build -w @shiftguard/scheduler

# Only once: bucket for the Terraform state
cd infra/bootstrap
terraform init
terraform apply -var account_id=<account> -var region=us-east-1
terraform output -raw backend_config > ../backend.hcl

cd ..
cp terraform.tfvars.example terraform.tfvars   # and fill in the values
terraform init -backend-config=backend.hcl
terraform apply
```

If the account already has Security Hub enabled, use `manage_security_hub = false`; otherwise, `destroy` would disable it. If an OIDC provider for your Azure DevOps organization already exists, import it before applying.

`backend.hcl` and `terraform.tfvars` are not committed to the repository.

## 2. Service connection

In **Project settings → Service connections → New → AWS**:

- **Access Key ID** and **Secret Access Key:** empty.
- **Role to Assume:** the `pipeline_role_arn` output.
- **Use OIDC:** checked.
- **Service connection name:** same as `ado_service_connection`.
- **Grant access permission to all pipelines:** unchecked. Authorize only the pipelines that must publish.

## 3. Pipeline step

```yaml
- task: ShiftGuard@1
  name: shiftguard

- task: AWSShellScript@1
  displayName: Send the report to AWS
  # Also when the gate fails, but only on the main branch.
  condition: and(succeededOrFailed(), eq(variables['Build.SourceBranch'], 'refs/heads/main'), ne(variables['shiftguard.ShiftGuardReportDir'], ''))
  inputs:
    awsCredentials: shiftguard-aws
    regionName: us-east-1
    scriptType: inline
    inlineScript: |
      set -euo pipefail
      aws s3api put-object \
        --bucket "$REPORTS_BUCKET" \
        --key "reports/$ORGANIZATION/$SYSTEM_TEAMPROJECT/$SYSTEM_DEFINITIONID/$BUILD_BUILDID/shiftguard-report.json" \
        --body "$REPORT_DIR/shiftguard-report.json" \
        --content-type application/json > /dev/null
  env:
    REPORTS_BUCKET: <reports_bucket output>
    ORGANIZATION: <organization>
    REPORT_DIR: $(shiftguard.ShiftGuardReportDir)
```

### Apply the exceptions approved in the portal

With extension 1.6 or later. An earlier step downloads the approved exceptions of that repository, and the task checks who approved them:

```yaml
- task: AWSShellScript@1
  displayName: Read the approved exceptions
  inputs:
    awsCredentials: shiftguard-aws
    regionName: us-east-1
    scriptType: inline
    inlineScript: |
      set -euo pipefail
      encode() { python3 -c 'import sys, urllib.parse as u; print(u.quote(sys.argv[1], safe=""))' "$1"; }
      mkdir -p "$EXCEPTIONS_DIR"
      aws s3 sync --delete --only-show-errors \
        "s3://$REPORTS_BUCKET/registry/$(encode "$ORGANIZATION")/$(encode "$SYSTEM_TEAMPROJECT")/$(encode "$BUILD_REPOSITORY_NAME")/" \
        "$EXCEPTIONS_DIR"
  env:
    REPORTS_BUCKET: <reports_bucket output>
    ORGANIZATION: <organization>
    EXCEPTIONS_DIR: $(Agent.TempDirectory)/shiftguard-exceptions

- task: ShiftGuard@1
  name: shiftguard
  inputs:
    governance: aws
    exceptionsDirectory: $(Agent.TempDirectory)/shiftguard-exceptions
```

- The exceptions in `shiftguard.yml` never apply (since version 1.8). Request in the portal those that are still needed. That file can only make the gate **stricter**: `exclude`, `tools`, a more permissive threshold or a lower severity are not applied either.
- **Minimum threshold:** with AWS there is no central one. Set `failOnSeverity` and `tools` in the task and require that template in the pipelines.
- `ORGANIZATION` must be written the same as in the upload step: S3 is case sensitive. If it does not match, the step fails on permissions.
- The task only applies the exceptions if the scanned code belongs to the repository named by `Build.Repository.Name`. When another repository triggers the pipeline, that variable changes: the log says so and nothing is suppressed.
- **GitHub repositories:** the prefix is `registry/github.com/$BUILD_REPOSITORY_NAME/`, not encoded, and each repository is authorized in the `github_repositories` Terraform variable.

## 4. Verify

In Security Hub, filter by **Product name = ShiftGuard**. If nothing shows up:

- The Lambda logs are in `/aws/lambda/shiftguard-ingest`; `report skipped` states the reason.
- Events that failed after the retries stay 14 days in the `shiftguard-ingest-failures` queue.

| In ShiftGuard           | In Security Hub                                  |
| ----------------------- | ------------------------------------------------ |
| Active finding          | `RecordState: ACTIVE`                            |
| Fixed                   | `RecordState: ARCHIVED`                          |
| Suppressed by exception | Workflow `SUPPRESSED`, with the reason as a note |
| Expired exception       | Workflow `NEW`                                   |

The workflow state changes only on those transitions; whatever an analyst edits is respected.

## 5. Publish the portal

From the repository root, with `BUCKET` and `DISTRIBUTION` taken from the `portal_bucket` and `portal_distribution_id` outputs:

```bash
npm run build -w @shiftguard/portal
aws s3 cp portal/dist/assets "s3://$BUCKET/assets" --recursive --cache-control "public, max-age=31536000, immutable"
aws s3 cp portal/dist "s3://$BUCKET" --recursive --exclude "assets/*" --cache-control "no-cache"
aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION" --paths "/*"
```

Create each user and assign them a role: `Viewer`, `Developer`, `SecurityApprover`, `RiskOwner` or `Admin`. Cognito sends them a temporary password that expires in 3 days.

```bash
aws cognito-idp admin-create-user --user-pool-id "$USER_POOL" --username persona@example.com --user-attributes Name=email,Value=persona@example.com Name=email_verified,Value=true --desired-delivery-mediums EMAIL
aws cognito-idp admin-add-user-to-group --user-pool-id "$USER_POOL" --username persona@example.com --group-name Viewer
```

The address is in the `portal_url` output. The portal fills up with the first report that arrives after installing it.

## Cost

Between 1 and 2 USD a month in a demo account: 1 USD for the KMS key and cents for the rest. Security Hub does not charge the first 10,000 finding imports a month, but **every build imports all the findings again**: 130 findings times 77 builds is already 10,000. Inspector is charged per image and is off by default.

## Protected audit

Each request and each decision is stored in the `shiftguard-audit` table. A separate Lambda copies each change to the bucket of the `audit_bucket` output, which the API cannot access. Object Lock retains it for 365 days (`audit_retention_days`) in _governance_ mode: only an administrator with a special permission can remove it earlier.

Two CloudWatch [alarms](#alarms-and-budget) must always be green:

| Alarm                         | What it means                       | What to do                                                                                                                        |
| ----------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `shiftguard-audit-not-copied` | A record did not reach the bucket   | Fix the cause the same day: the change is forgotten after 24 hours and the Lambda retries for 12. The original stays in the table |
| `shiftguard-audit-changed`    | Someone changed or deleted a record | Compare the table with the bucket, which keeps the original and the change                                                        |

Two others watch the exceptions the pipeline reads:

| Alarm                             | What it means                                | What to do                                                                                            |
| --------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `shiftguard-registry-not-updated` | A change was not published after the retries | Fix the cause soon: it may be a revocation the pipeline does not know about yet                       |
| `shiftguard-registry-refused`     | An event was not understood and was skipped  | Look for the reason in `/aws/lambda/shiftguard-registry` and compare the request with its publication |

And one watches the reports:

| Alarm                      | What it means                                | What to do                                                                                                                           |
| -------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `shiftguard-ingest-failed` | A report was not processed after the retries | Find the cause in `/aws/lambda/shiftguard-ingest`, fix it and empty the queue. The next build of that pipeline brings all up to date |

### Alarms and budget

Set `alert_email` in `terraform.tfvars` and apply. AWS sends an email to that address: **until you open its link, no alarm arrives**. Without `alert_email` there are no warnings and no budget, and you have to look at the alarms in CloudWatch.

- An email arrives when an alarm goes off. It is not repeated while it stays on, so empty its queue when you fix the cause.
- The budget covers **the whole account**, not only ShiftGuard. It warns past 80 % of `monthly_budget_usd` (10 USD by default) or when AWS forecasts that the month will exceed it. It stops nothing.

### Exception emails

The `shiftguard-scheduler` Lambda writes to people about the exception requests.

**Every 10 minutes**, when a request changes:

| What happened                       | To whom                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------- |
| It waits for a decision             | Those who can take it, by their role. Never whoever asked for the exception |
| Needs changes, approved or rejected | Whoever asked for it                                                        |
| Revoked                             | Whoever asked for it and those who approved it                              |

If it changes twice in that time, only the last change is told. Changes older than three days are not told, so turning it on does not send old news.

**Once a day**, at 13:00 UTC, it writes to whoever asked for each exception when 14, 7 and 1 days are left, and when it expires. In that last case it also writes to those who approved it. The email only has the number, the date and the link to the portal, and each person gets one with all their exceptions.

It also warns, once, whoever asked for the exception and those who approved it when the vulnerability it covers is especially dangerous:

- **CISA KEV:** somebody is already exploiting it.
- **EPSS:** the probability of it being exploited in the next 30 days reaches 10 %.

The exception **still applies**: a person reviews it and, if needed, revokes it in the portal. The Lambda downloads the whole public lists, so nobody outside learns which vulnerabilities the company has accepted. The warning only covers findings with a CVE number.

1. Set `notice_sender` in `terraform.tfvars` and apply. Without it, none of this is created.
2. Open the link that AWS sends to that address.
3. A new account is in the SES sandbox: **it can only write to verified addresses**. To try it, verify the address that receives too. To use it with the whole team, ask for production access in the SES console.

Use an address of a domain of yours, verified in SES with DKIM. With one from Gmail or another provider, many of these emails will end up as spam.

If `shiftguard-scheduler-failed` goes off, look for the cause in `/aws/lambda/shiftguard-scheduler`: `notice not sent` if somebody did not get their warning, `threat list not read` if KEV or EPSS could not be read. The next run tries again only what was missing; the warnings about dates and decisions, for three days. ShiftGuard does not learn about emails that bounce after being sent. To try it without waiting:

```bash
aws lambda invoke --function-name shiftguard-scheduler /dev/stdout
aws lambda invoke --function-name shiftguard-scheduler --cli-binary-format raw-in-base64-out --payload '{"job":"decisions"}' /dev/stdout
```

### Publish the exceptions again

The stream remembers one day. Do it **after the first deployment** of the registry, if there were already approved exceptions, and when one of those two alarms goes off. It uses your administration credentials and can be repeated safely: the latest version of each request always remains.

```bash
REPORTS_BUCKET=<reports_bucket output> node services/registry/dist-tools/republish.mjs
```

## Remove

The record of requests and its audit are protected: `destroy` fails before deleting them by mistake. If you really want to lose them:

1. Remove the deletion protection of the `shiftguard-requests` and `shiftguard-audit` tables.
2. Empty the audit bucket (`audit_bucket` output), with all its versions. During the Object Lock period, one year by default, only an administrator with the `s3:BypassGovernanceRetention` permission can do it.
3. Run:

```bash
terraform -chdir=infra destroy
```

It also deletes the reports. Two temporary leftovers remain: the KMS key, scheduled for deletion in 30 days (no cost in the meantime), and the state bucket, which is kept on purpose. To remove it, empty all its versions and run `destroy` in `infra/bootstrap`.
