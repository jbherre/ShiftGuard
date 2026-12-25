# ADR 0005 — Azure DevOps provisioning with GitOps and Terraform

**English** · [Español](0005-provisioning-gitops-terraform.es.md)

- Status: **accepted** (2026-12-21)
- Related: [ADR 0004](0004-ado-posture-management.md), [PROVISIONING.md](../PROVISIONING.md)

## Context

The product owner wants to create repos, pipelines and permissions following a standard, with policies applied from the start and detection of whatever does not comply.

## Options

| Option                                              | Pros                                                                                                                                            | Cons                                                                                                   |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **A. GitOps + Terraform (`microsoft/azuredevops`)** | Declarative, reviewable by PR, plan before apply, drift detection with `terraform plan`, official provider, a highly valued skill in interviews | Needs a desired-state repo and a platform pipeline; not every organization setting is in the provider  |
| B. Lambda that calls the ADO REST API               | Full control, immediate response                                                                                                                | Idempotency, plans and drift have to be reimplemented; the backend would need write permissions on ADO |
| C. Repo templates and manual scripts                | Simple                                                                                                                                          | Not governed, no drift detection, does not scale                                                       |

## Proposed decision

**A.** The portal only opens PRs on the `ado-platform` repo, with the user's identity. A platform pipeline with a federated identity (no secrets) runs `terraform plan` in the PR and `apply` after approval. Whatever the Terraform provider does not cover is implemented as an own resource, documented and with the same plan/apply cycle.

## Consequences

- The ShiftGuard backend never has write permissions on Azure DevOps. This greatly reduces the impact if someone compromises it.
- Posture remediation (Phase 6) is built on the same mechanism: a PR that restores the desired state.
- A _spike_ is needed to confirm provider coverage of branch policies, environment checks, repo permissions and adoption (`import`) of existing resources.
