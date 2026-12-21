# Pinned rule sets

Files here ship inside the task (`dist/rules`) and are passed to the scanners explicitly, so a
repository under scan cannot change or disable the rules.

| File            | Source                                                                                                             | Version | License                                                          | Git blob SHA                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------ | ------- | ---------------------------------------------------------------- | ------------------------------------------ |
| `gitleaks.toml` | [gitleaks/gitleaks `config/gitleaks.toml`](https://github.com/gitleaks/gitleaks/blob/v8.30.1/config/gitleaks.toml) | v8.30.1 | [MIT](https://github.com/gitleaks/gitleaks/blob/v8.30.1/LICENSE) | `256f64790ea6d954f0041024be2938089ae1e7a7` |

Update together with the scanner version in `tools.lock.json`, in a reviewed PR, and check
the blob SHA with `git hash-object <file>` against the upstream tag.
