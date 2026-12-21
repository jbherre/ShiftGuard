# ShiftGuard

> DevSecOps for Azure DevOps: run security scanners in your pipeline, see findings in a dedicated tab, gate builds by severity and govern security exceptions — with an optional AWS backend and web portal.

🚧 **Status:** Phase 0 (foundations). The extension is not published yet.

## Documentation

| Document                                                                       | Contents                                                                |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| [docs/PLAN.md](docs/PLAN.md)                                                   | Vision, phases, security design, development practices, costs (Spanish) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                                   | Full architecture with diagrams (Spanish)                               |
| [docs/TECH-STACK.md](docs/TECH-STACK.md)                                       | Technologies and why (Spanish)                                          |
| [docs/security/threat-model.md](docs/security/threat-model.md)                 | STRIDE threat model                                                     |
| [docs/security/exception-management.md](docs/security/exception-management.md) | Security exception process                                              |
| [docs/adr/](docs/adr/)                                                         | Architecture decision records                                           |

Full bilingual README (English / Spanish) arrives with Phase 1.

## Development

```bash
nvm use        # Node 24 LTS
npm ci
npm run verify # format, lint, typecheck, tests with coverage
```

## Security

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## License

[MIT](LICENSE)
