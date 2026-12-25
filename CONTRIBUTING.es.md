# Cómo contribuir a ShiftGuard

[English](CONTRIBUTING.md) · **Español**

## Requisitos

- Node.js 24 LTS (ver `.nvmrc`; Node ≥ 22.12 funciona en local).
- npm (incluido con Node). Instala con `npm ci`, nunca con `npm install` en CI.

## Flujo de trabajo

1. Crea una rama de corta duración desde `main`: `feat/…`, `fix/…`, `docs/…`, `chore/…`.
2. Usa [Conventional Commits](https://www.conventionalcommits.org/) (`feat(task): add checkov runner`).
3. Ejecuta `npm run verify` antes de hacer push (formato, documentación, lint, tipos y pruebas con cobertura).
4. Abre un pull request hacia `main`. Todas las comprobaciones deben pasar y se requiere una revisión.
5. Las decisiones de diseño importantes llevan un ADR en `docs/adr/`.

## Reglas de seguridad para contribuidores

- Nunca hagas commit de secretos, tokens ni archivos `.env`. La protección de push está activada.
- Nada de `eval`, `new Function`, `dangerouslySetInnerHTML` ni cadenas de comandos de shell: ejecuta las herramientas con arreglos de argumentos.
- Trata la salida de los escáneres (SARIF), el YAML y todo lo que venga de un repositorio como **entrada no confiable**: valídalo con esquemas.
- Cada dependencia nueva necesita una justificación en la descripción del PR. Prefiere la librería estándar.
- Fija las versiones exactas (`save-exact=true`); los scripts de instalación están desactivados (`ignore-scripts=true`).

## Pruebas

- La lógica de dominio en `packages/core` requiere una cobertura ≥ 90 % (el CI la exige).
- Las correcciones de errores incluyen una prueba de regresión.

Cada página está en inglés (`X.md`) y en español (`X.es.md`): cambia las dos. `npm run docs:check`
compara sus títulos y busca enlaces rotos.
