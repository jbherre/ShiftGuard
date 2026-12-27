# Two ways to govern: with AWS or with Azure DevOps only

**English** · [Español](GOVERNANCE-MODES.es.md)

> The decisions are in [ADR 0013](adr/0013-governance-modes.md). The code is ready and tested against a simulated Azure DevOps; it still has to be checked in a real organization ([section 7](#7-what-has-to-be-checked-in-a-real-organization)).

## 1. The idea

The requests, their rules and their screens are the same. What changes is where they are stored and who enforces the rules.

| Piece                  | With AWS                           | Azure DevOps only                                 |
| ---------------------- | ---------------------------------- | ------------------------------------------------- |
| Screens                | Web portal                         | Hub inside Azure DevOps, with the same components |
| Rules                  | `packages/core`                    | `packages/core`                                   |
| Requests               | DynamoDB                           | JSON files in the `shiftguard-config` repository  |
| Who enforces the rules | The API                            | The branch policies, and the task when it scans   |
| Approving              | Button in the portal               | Approving a pull request, from the hub or Repos   |
| Audit                  | Table and protected copy in S3     | Git history, pull request votes and comments      |
| Notifications          | Pending (4c)                       | The emails Azure DevOps already sends             |
| Cost                   | Pay per use, a few dollars a month | No cloud; see licenses in section 6               |

ADR 0001 rejected a hub without a backend because its rules would run in the browser. **That is not the case here: the Azure DevOps server applies the rules**, because nothing gets into `main` without meeting the branch policies.

## 2. Configuration repository

```text
shiftguard-config/
├─ shiftguard.json                                  # approving teams and minimum threshold
├─ requests/
│  ├─ one-approval/EXC-2026-0041.<repository>.<fingerprint>.json
│  └─ two-approvals/EXC-2026-0042.<repository>.<fingerprint>.json
└─ revocations/EXC-2026-0041.json
```

One file per request avoids conflicts between people. The folder decides who is asked to approve, and the name carries a code for the repository and the fingerprint of the finding, so each scan opens only the files it cares about. Files are only added: revoking means adding another one.

`shiftguard.json` has two optional settings for the whole project: `failOnSeverity`, the minimum threshold that no repository can relax, and `exclude`, the folders that are not counted (for example, `**/vendor/**`).

### The pull request is the request

| State in ShiftGuard      | In Azure DevOps                                   |
| ------------------------ | ------------------------------------------------- |
| Sent                     | Open pull request, with the new JSON              |
| Changes requested        | "Waiting for author" vote                         |
| Approved                 | Completed pull request: the file is in `main`     |
| Rejected or withdrawn    | Abandoned pull request, with its comment          |
| Revoked                  | Another pull request that adds `revocations/<id>` |
| Expiring soon or expired | Computed from the date in the file                |

The person asking still sees a form: the hub creates the branch, the file and the pull request with that person's identity. There is no PAT.

### Work items: follow-up, not approval

They are optional: the Ticket field of the request links the one that tracks the remediation plan. **They are not proof of approval:** process rules cannot require that the approver differs from the requester, and there are permissions that bypass them.

## 3. How it is enforced

| Rule                                  | Control                                                                                                                      |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Nobody approves their own request     | Branch policy: the vote of whoever creates the pull request, or whoever made the last push, does not count                   |
| Someone with authority approves       | Required reviewer team per folder: security in all of them, and risk owner in `two-approvals/`                               |
| Two different people                  | The task requires two different people when it scans, and the extension warns if someone is in both teams                    |
| What is approved is what was read     | A new push resets the votes. The pull request brings a single file, and its rule and its file are those of the finding       |
| The declared severity is the real one | The task compares it with the finding: if it is higher, it requires what that severity asks and, if unmet, does not suppress |
| The duration is the allowed one       | Measured from when the pull request was completed, with the maximum for the severity in the scan                             |
| Nobody writes directly to `main`      | Pull request required; nobody gets permission to bypass policies or force push                                               |

**The task has the last word.** On every scan it reads `main`, validates again the format, scope, date and who voted on the pull request, and when in any doubt it **does not suppress**. It does not rely only on a pull request validation, because its author could change that YAML.

**Only the _squash_ merge works,** which leaves a single commit per request. With another merge type, the task cannot relate the file to its votes and does not apply it. The assistant leaves only that option.

The hub includes an assistant that creates these policies and a check that warns if someone changed them.

### Setup without cloud

1. With the ShiftGuard extension 1.7 or later already installed, install **ShiftGuard Governance** from the Marketplace. During the preview, ask for it to be shared with your organization.
2. In the project, create an **empty** repository named `shiftguard-config`, and two teams with no members in common: security and risk owners.
3. In **ShiftGuard → Setup**, in the menu of the project, pick the two teams. The assistant creates the file and the policies; whoever uses it needs the _Edit policies_ permission.
4. Give the build identity of the project read permission on `shiftguard-config` and use the task as shown below.

![A request in the extension: what is asked, the finding and which approvals are missing](images/governance-request.png)

![The setup: who approves, which protections the repository has and which pipelines use the registry](images/governance-setup.png)

## 4. How to choose

In the `governance` input of the task (extension 1.6 or later):

```yaml
jobs:
  - job: seguridad
    uses:
      repositories: [shiftguard-config] # gives the job token read access
    steps:
      - checkout: self
      - task: ShiftGuard@1
        inputs:
          governance: azure-devops # none (default) | azure-devops | aws
```

`uses` needs the repository declared in `resources`:

```yaml
resources:
  repositories:
    - repository: shiftguard-config
      type: git
      name: shiftguard-config
```

- `none`: there is no registry, so no exception applies. It is the default.
- `azure-devops`: exceptions approved in `shiftguard-config`.
- `aws`: exceptions approved in the portal. An earlier step downloads them ([AWS.md](AWS.md)).
- **`shiftguard.yml` can only make the gate stricter**, always. `exceptions`, `exclude`, `tools`, a more permissive threshold or a lower severity are not applied, and the log says so: they would be exceptions that nobody approved.
- **One repository per job:** with a registry, the task checks that the scanned folder is that of the repository named by the build. With several `checkout` steps, or if another repository triggered the pipeline, it applies no exception and the log says so.
- **`file` no longer exists** (version 1.8, [ADR 0015](adr/0015-central-exceptions.md)): a pipeline that still says so runs as with `none` and shows a warning.

**To change mode:** export in one and import in the other. Each exception is requested and approved again in the destination. The exported file keeps who had approved it and when, as a reference and not as proof.

## 5. What is lost without cloud

- **A project administrator can change the policies.** The audit log of the organization, which would show it, only exists if the organization is connected to Entra ID, is off by default and keeps 90 days. With AWS, the protected copy is out of reach of Azure DevOps.
- **A single organization**, and approvers with an account in it.
- **No Security Hub and no ECR images.**
- **Trends** limited by build retention.
- **Daily tasks**, such as warning about expirations: with a scheduled pipeline.

**Recommendation:** Azure DevOps only for a team or an organization that cannot create anything in the cloud; AWS when there are several organizations, external auditors or a need for evidence that not even an administrator can alter.

## 6. Permissions and licenses

- **A separate extension, "ShiftGuard Governance".** Creating branches and pull requests requires the `vso.code_write` permission, which Azure DevOps marks as high privilege. If it were in the current extension, people who only scan would be asked for it too.
- **Approvers with a Basic license** in private projects: Stakeholder cannot access Repos. The first 5 Basic users are free.
- **Each pipeline declares the configuration repository** with `uses`, because new organizations limit the build token to the declared repositories.

## 7. What has to be checked in a real organization

The official documentation does not make it fully clear. The last column says what happens if the answer is not the expected one.

| Question                                                                          | If the answer is different                                                                                                |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Does a single vote satisfy two teams when someone is in both?                     | Nothing: the task requires two different people in any case                                                               |
| Can the job token read `shiftguard-config`, with and without `uses`?              | The step fails and explains which permission is missing; nothing is suppressed                                            |
| Does a single call create the branch and the file, and fail if it already exists? | The branch would have to be created first; today the extension depends on this case                                       |
| Can Governance put its entries in the section of the other extension?             | It goes back to _Repos_, and the menu of the views still links them ([ADR 0014](adr/0014-one-section-in-azure-devops.md)) |

### The test, step by step

It needs three accounts with a Basic license: who asks, security and risk owner. Use a test project.

1. Follow the [setup](#setup-without-cloud). In **Setup**, the four protections must be green.
2. Copy `demo/` to a new repository of the project and create a pipeline with [`azure-pipelines.governance.yml`](../demo/azure-pipelines.governance.yml).
3. Do these tests in order, each with the account it says:

| #   | Who        | What they do                                                            | What must happen                                                                              |
| --- | ---------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 1   | Who asks   | Runs the pipeline                                                       | It fails because of the findings, not of permissions. The log says `Suppressed: 0`            |
| 2   | Who asks   | In **ShiftGuard → Findings**, asks for an exception of a **medium** one | A pull request opens in `shiftguard-config` with a single file                                |
| 3   | Who asks   | Approves their own pull request in Repos                                | It does not complete: their vote does not count                                               |
| 4   | Security   | Approves it in **Exceptions**                                           | It completes on its own, with _squash_                                                        |
| 5   | Who asks   | Runs the pipeline again                                                 | `Suppressed: 1`                                                                               |
| 6   | Who asks   | Asks for another, of a **high** finding. Security approves it           | Still open: the risk owner is missing                                                         |
| 7   | Risk owner | Approves it. The pipeline runs                                          | `Suppressed: 2`, and one less in `Blocking`                                                   |
| 8   | Who asks   | Revokes the first one, and security approves it                         | In the next scan, `Suppressed: 1`                                                             |
| 9   | Who asks   | Removes `resources` and `uses` from the YAML and runs it                | It fails and says which permission is missing, or works if the organization does not limit it |

If anything is different, keep the log of the ShiftGuard step and the link to the pull request.

## Sources

- [Branch policies](https://learn.microsoft.com/azure/devops/repos/git/branch-policies)
- [Permissions of an extension](https://learn.microsoft.com/azure/devops/extend/develop/manifest)
- [Pipeline token](https://learn.microsoft.com/azure/devops/pipelines/process/access-tokens)
- [Stakeholder access](https://learn.microsoft.com/azure/devops/organizations/security/stakeholder-access)
- [Work item rules](https://learn.microsoft.com/azure/devops/organizations/settings/work/rule-reference)
- [Organization auditing](https://learn.microsoft.com/azure/devops/organizations/audit/azure-devops-auditing)
