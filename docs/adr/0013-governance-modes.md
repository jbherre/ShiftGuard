# ADR 0013: Governance with AWS or with Azure DevOps only

**English** · [Español](0013-governance-modes.es.md)

- Status: **accepted** (2026-12-25)
- Extends: [ADR 0001](0001-portal-hosting.md) and [ADR 0012](0012-request-engine.md)
- Changed by [ADR 0015](0015-central-exceptions.md): the `file` mode no longer exists
- User guide: [GOVERNANCE-MODES.md](../GOVERNANCE-MODES.md)

## Context

Not every organization can create cloud resources. Also, up to version 1.5 the task applied any exception written in `shiftguard.yml`, without checking whether someone had approved it.

## Decision

1. **The task has a `governance` input:** `file` (default, as always), `azure-devops` or `aws`. With the last two, the exceptions in `shiftguard.yml` are not applied: there would be two truths.
2. **The task decides with facts no one can write by hand.** In Azure DevOps, the votes of the pull request that brought each file, and the team Azure DevOps counted each vote for. In AWS, what a Lambda publishes from the audit record.
3. **The severity is the one from the scan**, not the one the request declares. It is used to compute how many approvals are needed.
4. **When in doubt, nothing is suppressed.** A file that cannot be verified leaves the finding active and the reason in the log. If the whole registry cannot be read, the step fails: the project's minimum threshold also comes from there.
5. **With a registry, `shiftguard.yml` can only make the gate stricter.** Excluding a folder or lowering a severity from the repository itself would be an unapproved exception. Trivy and Checkov do not read their configuration from the repository either (`.trivyignore`, `trivy.yaml`, `.checkov.yaml`), as was already the case with Gitleaks and Opengrep. In `file` mode they still read it, as before. In all modes, the repository's Opengrep rules run separately: none can replace a built-in one by using the same identifier.
6. **Registry files are only added.** Revoking adds another file. The task rejects a request with more than one commit, so no one can change it after it is approved.
   It also rejects one that arrived together with other files or on the branch of another request, and one that describes a rule or a file different from those of the finding: the approver may not have known what they were approving.
7. **The branch name reserves the number**, because Azure DevOps does not allow creating two with the same name.
8. **Approvals do not move between modes.** On import, each exception is requested again at the destination: whoever can write the exported file could invent approvals.
9. **The governance extension is separate**, because it needs `vso.code_write`.

## What a pipeline can still do

The repository team controls the YAML: it can set `governance: file` again or remove the task. The report says which mode was used and the governance extension flags the pipelines that do not use the registry. To prevent it, a template has to be required with the Azure DevOps _Required template_ check.

## Consequences

- A project administrator can change branch policies. For each request, the task detects a pull request completed without meeting them, or a direct change. It does not detect a policy relaxed before approving, or a direct change to `shiftguard.json` or to `revocations/`: so no one must have permission to bypass policies in that repository. With AWS, the protected copy is out of their reach.
- Removing a file from `revocations/` makes an already approved exception valid again, if it has not expired. It requires security approval.
- The history the extension shows comes from the pull request comments and is informative. What decides are the votes.
- Gitleaks hides the secret, so its fingerprint depends on the rule, the file and the line. An approved false positive would cover another secret written on that same line.
- The Azure DevOps behavior described in [section 7 of the guide](../GOVERNANCE-MODES.md#7-what-has-to-be-checked-in-a-real-organization) is taken from its documentation and still has to be checked in a real organization.
