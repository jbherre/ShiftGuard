# ShiftGuard Governance

Security exceptions with approvals, inside Azure DevOps and without any cloud account.

- **Request** an exception from a finding of the latest ShiftGuard report.
- **Approve** it with the teams you choose: one for security and one that accepts the risk.
- **Audit** who asked, who voted and when.
- **Set up** in a minute: choose two teams and the extension creates the branch policies.

## How it works

Each request is a JSON file in a pull request to the repository `shiftguard-config` of your project.
Everything is done with the account of the person who uses it. The branch policies of Azure Repos
and the ShiftGuard task enforce the approvals, not this page: on every scan the task reads who
approved each exception and ignores the ones without the approvals they need.

## To start

It needs the **ShiftGuard** extension, 1.7 or later: both share one section in the menu of the project.

1. Create an empty repository named `shiftguard-config` in your project.
2. Open **ShiftGuard > Setup** in the menu of the project and choose the two teams.
3. In your pipelines, use the ShiftGuard task with `governance: azure-devops`.

## Permissions it asks for

| Scope            | What for                                            |
| ---------------- | --------------------------------------------------- |
| `vso.build`      | Read the ShiftGuard reports of the pipelines        |
| `vso.code_write` | Pull requests, votes and policies of the repository |
| `vso.project`    | Read the teams and who is in them                   |

The extension sends nothing outside your organization and stores no tokens. It never deletes or
changes a branch policy: it only adds the ones that are missing.
