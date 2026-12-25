# ADR 0007: Almost automatic maintenance of the scanners

**English** · [Español](0007-scanner-update-bot.es.md)

- Status: **accepted** (2026-12-21)

## Context

ShiftGuard pins each scanner (version + SHA-256) in `tools.lock.json`, inside the task. That protects the supply chain, but requires updating by hand. Dependabot and Renovate do not work: they cannot verify release binaries. Updating from the portal does not either: the portal would need to write to the repo and publish the extension, a privilege a web application must not have.

## Decision

An own bot (`packages/updater` + `.github/workflows/scanner-updates.yml`) that runs daily:

1. **Quarantine:** it only takes stable releases that have been published for a minimum number of days, according to the strength of the available verification: 3 days with a Sigstore signature, 7 with a checksums file and 14 with only the GitHub digest. If the newest release does not ship the binaries (Checkov sometimes), it tries the previous one.
2. **Verification** with the strongest thing each project offers, configured in `tool-sources.json`:

   | Scanner  | Verification                                                                 |
   | -------- | ---------------------------------------------------------------------------- |
   | Trivy    | Sigstore bundle signed by `reusable-release.yaml` on a `v*` tag              |
   | Opengrep | Cosign certificate and signature of the `opengrep/opengrep` release workflow |
   | Gitleaks | Release checksums file + GitHub digest; rules by git blob of the tag         |
   | Checkov  | GitHub digest only (the project does not sign or publish checksums)          |

   cosign is pinned by SHA-256.

3. **Tests:** full suite, rule tests and a **contract test**: the task packaged with the new version must still find in `demo/` the planted findings of each scanner.
4. **One PR per scanner.** It merges by itself (auto-merge, squash) when verification, contract and project health are fine and it is not a major version; the required branch checks still apply. In any other case it stays with the `needs-review` label.
5. **Health:** if a project is archived or changes license, an issue is opened. Policy: an abandoned scanner, or one with a non-open license, is removed in a minor version, with notice.

## Security of the bot itself

- Minimal permissions per job; the write token exists only in the push and PR step, never in the steps that run the new binaries (`persist-credentials: false`).
- Downloads only from `github.com`; the lock only accepts GitHub release URLs.
- The bot does not publish the extension: a new version reaches users only with the release (manual for now).
- `tool-sources.json` (signing identities, expected licenses) is reviewed as code.

## Consequences

- Maintenance: review only the PRs with `needs-review` (major versions, failed verification or contract).
- Checkov stays on the most recent version with binaries and with the weakest verification; if it stops publishing binaries, another way of installing it will be evaluated.
- Requires in the repo: allow GitHub Actions to create PRs and enable auto-merge. PRs created with `GITHUB_TOKEN` do not trigger workflows, so the bot dispatches CI and CodeQL on its branch.
