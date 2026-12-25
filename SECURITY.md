# Security Policy

**English** · [Español](SECURITY.es.md)

ShiftGuard is a security tool, so we hold it to a high bar. Thank you for helping keep it and its users safe.

## Supported versions

| Version                           | Supported |
| --------------------------------- | --------- |
| latest minor of the current major | ✅        |
| older versions                    | ❌        |

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

Report privately through GitHub: **[Report a vulnerability](https://github.com/jbherre/ShiftGuard/security/advisories/new)**
(GitHub private vulnerability reporting). Include:

- Affected component (pipeline task, Azure DevOps UI, portal, API, infrastructure).
- Version or commit.
- Steps to reproduce or proof of concept.
- Impact as you understand it.

## What to expect

| Step                                        | Target                  |
| ------------------------------------------- | ----------------------- |
| Acknowledgement                             | 3 business days         |
| Initial assessment and severity (CVSS)      | 7 business days         |
| Fix for critical/high                       | 30 days                 |
| Public advisory and credit (if you want it) | after a fix is released |

We follow coordinated disclosure and will keep you informed throughout.

## Scope

In scope: code in this repository, the published Azure DevOps extension and the reference AWS deployment.
Out of scope: vulnerabilities found **by** ShiftGuard in your own code, findings in the intentionally vulnerable `demo/` folder, and third-party scanners (report those upstream: Trivy, Checkov, Gitleaks, Opengrep).

## Checking a release

Each GitHub release has the extension built from its tag and its signed provenance:

```bash
gh attestation verify jcbherre.shiftguard-<version>.vsix --repo jbherre/ShiftGuard
```

## Security design

Every file that ShiftGuard reads comes from a repository or a scanner, so it is untrusted. The parsers
have property-based tests ([packages/core/test/fuzz.test.ts](packages/core/test/fuzz.test.ts)) that try
thousands of generated inputs in each run of the CI.

See [docs/PLAN.md](docs/PLAN.md#4-security-design), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
and [docs/security/threat-model.md](docs/security/threat-model.md).
