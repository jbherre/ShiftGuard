# ADR 0009: Ingestion on AWS with OIDC, S3, Lambda and Security Hub

**English** · [Español](0009-aws-ingest.es.md)

- Status: **accepted** (2026-12-21)

## Context

Phase 3 takes the findings of each pipeline to AWS Security Hub without storing AWS keys in Azure DevOps or in the repository. It must also be created and destroyed with Terraform in a low-cost demo account.

## Decision

1. **Identity:** an IAM OIDC provider for `vstoken.dev.azure.com/<organization GUID>` and a role that only **one** service connection can assume (exact `sub`, no wildcards). The role only has `s3:PutObject` on `reports/<organization>/<project>/` and `kms:GenerateDataKey` through S3.
2. **Upload:** an `AWSShellScript@1` step from AWS Toolkit for Azure DevOps runs `aws s3api put-object`. The ShiftGuard task knows nothing about AWS: it only publishes the report folder in `ShiftGuardReportDir`.
3. **Ingestion:** S3 invokes a Lambda that treats the report as untrusted input (same zod schema and size limit as the tab), saves the state in DynamoDB and imports the findings in ASFF format.
4. **State at the end:** DynamoDB is updated only when Security Hub has accepted everything. Transitions (fixed, suppressed, reopened) are computed against that state, so a retry repeats them instead of losing them.
5. **Reports that are ignored:** those of pull requests compared with their target branch and those of builds older than the last one processed. Both would archive findings that are still on the branch.
6. **Security Hub CSPM** is enabled without default standards, because their controls are charged. Inspector stays off by default.
7. **Terraform 1.10 or later**, with state in S3 and native locking. `allowed_account_ids` prevents applying to another account. The account owner runs `apply`, not CI.

## Alternatives

| Option                                           | Why not                                                                                                                                                                                               |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `S3Upload@1` task from AWS Toolkit               | Calls `HeadBucket` (requires `s3:ListBucket` on the whole bucket) and always sends an ACL, which a `BucketOwnerEnforced` bucket rejects except with `bucket-owner-full-control` and `s3:PutObjectAcl` |
| ShiftGuard requests the OIDC token and calls STS | More own code handling credentials, and the AWS SDK inside the task                                                                                                                                   |
| Send to Security Hub directly from the pipeline  | The pipeline role could write any finding in the account, and there would be no state to detect what was fixed                                                                                        |
| OpenTofu                                         | The user prefers Terraform; the code uses nothing exclusive to either                                                                                                                                 |

## Consequences

- The agent needs AWS CLI v2 (Microsoft-hosted agents include it).
- Whoever can use the service connection can upload fake reports **for their project**; it has to be limited to specific pipelines (T34).
- Matching with Inspector by image digest is still pending: the demo publishes no images.
