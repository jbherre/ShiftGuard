# Contributing to ShiftGuard

**English** · [Español](CONTRIBUTING.es.md)

## Requirements

- Node.js 24 LTS (see `.nvmrc`; Node ≥ 22.12 works locally).
- npm (bundled with Node). Install with `npm ci`, never `npm install` in CI.

## Workflow

1. Create a short-lived branch from `main`: `feat/…`, `fix/…`, `docs/…`, `chore/…`.
2. Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat(task): add checkov runner`).
3. Run `npm run verify` before pushing (format, documentation, lint, typecheck, tests with coverage).
4. Open a pull request to `main`. All checks must pass and one review is required.
5. Significant design decisions get an ADR in `docs/adr/`.

## Security rules for contributors

- Never commit secrets, tokens or `.env` files. Push protection is enabled.
- No `eval`, `new Function`, `dangerouslySetInnerHTML` or shell command strings: run tools with argument arrays.
- Treat scanner output (SARIF), YAML and anything from a repository as **untrusted input**: validate with schemas.
- New dependencies need a reason in the PR description. Prefer the standard library.
- Pin versions exactly (`save-exact=true`); install scripts are disabled (`ignore-scripts=true`).

## Tests

- Domain logic in `packages/core` requires ≥ 90 % coverage (enforced in CI).
- Bug fixes come with a regression test.

Every page is in English (`X.md`) and Spanish (`X.es.md`): change both. `npm run docs:check` compares
their headings and looks for broken links.
