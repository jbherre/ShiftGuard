# ShiftGuard documentation

**English** · [Español](README.es.md)

New here? Start with the [README](../README.md) ([Español](../README.es.md)).

| I want to…                                             | Document                                                             |
| ------------------------------------------------------ | -------------------------------------------------------------------- |
| Install the task and configure `shiftguard.yml`        | [README](../README.md#installation)                                  |
| Use the web portal                                     | [PORTAL.md](PORTAL.md)                                               |
| Send findings to AWS                                   | [AWS.md](AWS.md)                                                     |
| Know which AWS services it uses, the cost and capacity | [AWS.md](AWS.md#services-it-uses)                                    |
| Understand how it works inside                         | [ARCHITECTURE.md](ARCHITECTURE.md)                                   |
| Request or approve an exception                        | [security/exception-management.md](security/exception-management.md) |
| See the threats and their controls                     | [security/threat-model.md](security/threat-model.md)                 |
| See the technologies and why                           | [TECH-STACK.md](TECH-STACK.md)                                       |
| Know the plan and what is missing                      | [PLAN.md](PLAN.md)                                                   |
| Understand the metrics                                 | [METRICS.md](METRICS.md)                                             |
| Read what is planned for Phase 5                       | [POSTURE.md](POSTURE.md), [PROVISIONING.md](PROVISIONING.md)         |
| Know the standard for branches, names and self-service | [REPOSITORY-STANDARD.md](REPOSITORY-STANDARD.md)                     |
| Choose between AWS and only Azure DevOps               | [GOVERNANCE-MODES.md](GOVERNANCE-MODES.md)                           |

## Technical decisions

| ADR                                               | Decision                                       |
| ------------------------------------------------- | ---------------------------------------------- |
| [0001](adr/0001-portal-hosting.md)                | The portal lives in AWS                        |
| [0002](adr/0002-portal-frontend-stack.md)         | React and Vite as a static site                |
| [0003](adr/0003-node-runtime.md)                  | Node version                                   |
| [0004](adr/0004-ado-posture-management.md)        | Azure DevOps posture                           |
| [0005](adr/0005-provisioning-gitops-terraform.md) | Creating repos and pipelines with Terraform    |
| [0006](adr/0006-code-analysis-engine.md)          | Code analysis engine                           |
| [0007](adr/0007-scanner-update-bot.md)            | Bot that updates the scanners                  |
| [0008](adr/0008-hub-build-execute-scope.md)       | Hub permission                                 |
| [0009](adr/0009-aws-ingest.md)                    | Ingestion in AWS                               |
| [0010](adr/0010-portal-identity-and-api.md)       | Portal identity and API                        |
| [0011](adr/0011-shared-interface.md)              | One interface for the portal and the extension |
| [0012](adr/0012-request-engine.md)                | Request engine, exceptions and audit           |
| [0013](adr/0013-governance-modes.md)              | Governance with AWS or only with Azure DevOps  |
| [0014](adr/0014-one-section-in-azure-devops.md)   | One single section in Azure DevOps             |
| [0015](adr/0015-central-exceptions.md)            | Exceptions only in a central registry          |
