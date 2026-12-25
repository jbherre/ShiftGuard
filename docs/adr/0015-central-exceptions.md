# ADR 0015: Exceptions only in a central registry

**English** · [Español](0015-central-exceptions.es.md)

- Status: **accepted** (2026-12-25)
- Changes: [ADR 0013](0013-governance-modes.md), which kept `file` as the default mode

## Context

By default, the task applied the exceptions written in the `shiftguard.yml` of each repository. Whoever writes the code can write that file too, so they could approve their own exceptions, leave folders out or lower a severity. Protecting it depended on each repository having the right branch policies.

## Decision

1. **The `file` mode disappears.** The `governance` input accepts `none` (default), `azure-devops` and `aws`.
2. **`shiftguard.yml` can only make the gate stricter, always.** Before, that was only so with a registry.
3. **Without a registry, no exception applies.** The safe side is to block.
4. **An old file does not break the pipeline.** What does not apply is ignored with a warning, and `governance: file` works as `none`.
5. **The portal no longer gives a text to paste.** An approved exception applies on its own in the next scan.

## Alternatives

- **Keep `file` and demand branch policies.** ShiftGuard cannot check them in every repository, and an administrator of the repository can change them.
- **Fail when there is no registry.** It would force everybody to set one up before the first scan.

## Consequences

- Repositories with `exceptions` or `exclude` in their file will see those findings again. They have to be requested in the registry, and the folders go in `shiftguard.json`, for the whole project.
- With `none` or `aws` there is no place to exclude folders.
- **The pipeline is still a file of the repository.** Whoever edits it can remove the task or set `failOnSeverity: none`. The _Required template_ check of Azure DevOps prevents it.
- The scan of ShiftGuard itself chooses its files in `scripts/scan-self.mjs`, and now fails the CI when the gate fails.
