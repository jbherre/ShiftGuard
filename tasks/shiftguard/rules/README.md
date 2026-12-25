# Pinned rule sets

**English** · [Español](README.es.md)

Files here ship inside the task (`dist/rules`) and are passed to the scanners explicitly, so a
repository under scan cannot change or disable the rules.

| File            | Source                                                                                                             | Version | License                                                          | Git blob SHA                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------ | ------- | ---------------------------------------------------------------- | ------------------------------------------ |
| `gitleaks.toml` | [gitleaks/gitleaks `config/gitleaks.toml`](https://github.com/gitleaks/gitleaks/blob/v8.30.1/config/gitleaks.toml) | v8.30.1 | [MIT](https://github.com/gitleaks/gitleaks/blob/v8.30.1/LICENSE) | `256f64790ea6d954f0041024be2938089ae1e7a7` |

Update together with the scanner version in `tools.lock.json`, in a reviewed PR, and check
the blob SHA with `git hash-object <file>` against the upstream tag.

## `opengrep/`: ShiftGuard rule pack (MIT)

Own rules for [Opengrep](https://github.com/opengrep/opengrep) (the open fork of Semgrep CE,
see ADR 0006), focused on OWASP Top 10 and OWASP CI/CD risks. Severity comes from each rule's
`security-severity` score (9.5 critical, 7.5 high, 5.5 medium, 3.0 low).

| File                  | Covers                                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `python.yml`          | eval/exec, shell commands, SQL by formatting, pickle/yaml.load, TLS off, MD5/SHA-1, Flask debug            |
| `javascript.yml`      | eval/Function, child_process, SQL by concatenation, TLS off, weak hashes, DOM XSS, Math.random tokens      |
| `java.yml`            | SQL by concatenation, Runtime.exec / sh -c, ObjectInputStream, weak hashes, trust-all TLS                  |
| `csharp.yml`          | SQL by concatenation, BinaryFormatter / TypeNameHandling, weak hashes, TLS off, cmd/sh with input          |
| `go.yml`              | SQL with Sprintf, sh -c, InsecureSkipVerify, weak hashes                                                   |
| `azure-pipelines.yml` | persistCredentials, inline `$(System.AccessToken)`, download-and-execute, literal secrets, unpinned images |

Every rule has positive and negative cases in `test/rules/` (`# ruleid:` / `# ok:` annotations).
Run them with `npm run test:rules` (Linux; CI runs it on every change). The script uses
`--strict`, so a rule file that does not load fails the run instead of being skipped.
