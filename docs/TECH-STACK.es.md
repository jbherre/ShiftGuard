# ShiftGuard — Tecnologías

[English](TECH-STACK.md) · **Español**

Versiones vigentes a diciembre de 2026. Se fijan exactas en los `package.json` y en `tools.lock.json`, y Dependabot las actualiza.

## Lenguajes y runtime

| Tecnología      | Versión                             | Dónde                        | Por qué                                                                                                                             |
| --------------- | ----------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript      | 6.0                                 | Todo el código               | Tipado estricto; un solo lenguaje para tarea, UI, backend y portal. Se usa 6.0 y no 7.x porque `typescript-eslint` aún no soporta 7 |
| Node.js         | 24 LTS (respaldo 20 en la tarea)    | Tarea, Lambdas, tooling      | Node 20 ya no tiene soporte ([ADR 0003](adr/0003-node-runtime.es.md))                                                               |
| HCL (Terraform) | Terraform ≥ 1.10, proveedor AWS 6.x | `infra/`                     | Infraestructura como código, fácil de crear y destruir                                                                              |
| YAML            | —                                   | Pipelines y `shiftguard.yml` | Formato nativo de Azure Pipelines                                                                                                   |

## Escáneres (Fases 1 y 2)

| Herramienta            | Qué detecta                                     | Salida |
| ---------------------- | ----------------------------------------------- | ------ |
| Trivy (Aqua Security)  | Vulnerabilidades en dependencias e imágenes     | SARIF  |
| Checkov (Prisma Cloud) | Malas configuraciones en Terraform y Dockerfile | SARIF  |
| Gitleaks               | Secretos en el código                           | SARIF  |
| Semgrep CE             | Patrones inseguros en el código                 | SARIF  |

## Tarea de pipeline (`tasks/shiftguard`)

| Librería                       | Uso                                                                                |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| `azure-pipelines-task-lib` 5.x | Inputs, ejecución segura de procesos (`ToolRunner`), comandos de logging, adjuntos |
| `azure-pipelines-tool-lib` 2.x | Descarga y caché de binarios                                                       |
| `zod` 4.x                      | Validación de `shiftguard.yml` y del SARIF                                         |
| `yaml` 2.x                     | Parseo seguro de YAML                                                              |
| `esbuild`                      | Empaqueta la tarea en un solo archivo (sin `node_modules` en el `.vsix`)           |
| AWS SDK v3 (Fase 3)            | Subida a S3 y llamadas firmadas a la API                                           |

## Interfaz (`packages/design`) — ver [ADR 0011](adr/0011-shared-interface.es.md)

La comparten el portal, la pestaña del build y el hub.

| Tecnología               | Uso                                                                |
| ------------------------ | ------------------------------------------------------------------ |
| React 19                 | Componentes propios, sin librería visual                           |
| CSS con variables        | Temas claro y oscuro, y el aspecto de Azure DevOps en la extensión |
| SVG propio               | Compuerta, tendencia y demás gráficos                              |
| Web Animations API       | Movimiento sin librerías                                           |
| i18next                  | Español e inglés                                                   |
| Archivo y JetBrains Mono | Tipografías, servidas desde el propio portal                       |

## Extensión de Azure DevOps (`ui/`)

| Librería                                                        | Uso                                                      |
| --------------------------------------------------------------- | -------------------------------------------------------- |
| `azure-devops-extension-sdk` 5.x + `azure-devops-extension-api` | Contexto del build, token de corta duración, REST de ADO |
| esbuild                                                         | Un archivo por vista                                     |
| `tfx-cli`                                                       | Empaquetado y publicación del `.vsix`                    |

## Backend en AWS (`services/`, Fase 3–4)

| Servicio                        | Uso                                                            |
| ------------------------------- | -------------------------------------------------------------- |
| AWS Lambda (`nodejs24.x`)       | `ingest` y `api`; `scheduler` en la entrega 4c                 |
| Cognito                         | Usuarios, MFA y roles del portal                               |
| DynamoDB (on-demand)            | Escaneos, hallazgos, pipelines y sesiones                      |
| S3                              | Reportes SARIF, estáticos del portal, estado de Terraform      |
| CloudFront (+ WAF opcional)     | Entrada del portal, cabeceras de seguridad                     |
| KMS                             | Cifrado de reportes y tablas                                   |
| EventBridge Scheduler           | Vencimientos, revalidación KEV/EPSS, avisos                    |
| SES / webhook de Teams          | Notificaciones                                                 |
| Security Hub (ASFF)             | Hallazgos centralizados + auditoría de la propia cuenta (FSBP) |
| Amazon Inspector + ECR          | Vulnerabilidades de imágenes de contenedor                     |
| IAM OIDC provider               | Pipeline → AWS sin llaves (workload identity federation)       |
| CloudWatch, CloudTrail, Budgets | Observabilidad, auditoría y control de costo                   |

## Portal web (`portal/`, Fase 4) — ver [ADR 0002](adr/0002-portal-frontend-stack.es.md)

| Librería             | Uso                                                |
| -------------------- | -------------------------------------------------- |
| Vite 8               | Sitio estático, sin servidor de páginas            |
| TanStack Router      | Rutas y filtros en la dirección, validados con zod |
| TanStack Query       | Datos del servidor y caché                         |
| `@shiftguard/design` | Toda la interfaz                                   |

## Identidad

| Tecnología                   | Uso                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Amazon Cognito               | Login del portal (OIDC + PKCE), MFA y un grupo por rol ([ADR 0010](adr/0010-portal-identity-and-api.es.md)) |
| Workload identity federation | Azure DevOps → AWS, sin secretos                                                                            |
| Token del SDK de ADO         | Pestaña y hub, sin PAT                                                                                      |

## Calidad, pruebas y seguridad del proyecto

| Herramienta                                                | Uso                                           |
| ---------------------------------------------------------- | --------------------------------------------- |
| ESLint 10 + `typescript-eslint` + `eslint-plugin-security` | Reglas estrictas y de seguridad               |
| Prettier                                                   | Formato                                       |
| Vitest 5 + cobertura V8                                    | Pruebas unitarias (≥ 90 % en `core`)          |
| Testing Library, Playwright, axe-core                      | Pruebas de UI, e2e y accesibilidad            |
| OWASP ZAP (baseline)                                       | DAST contra el portal desplegado              |
| CodeQL                                                     | SAST del propio código en GitHub              |
| OpenSSF Scorecard                                          | Salud de la cadena de suministro del repo     |
| Dependabot                                                 | Actualización de dependencias y acciones      |
| Trivy (SBOM CycloneDX) + Sigstore cosign                   | SBOM y firma de artefactos                    |
| ShiftGuard                                                 | Se escanea a sí mismo en el CI (_dogfooding_) |

## CI/CD y plataforma

| Tecnología                | Uso                                                                               |
| ------------------------- | --------------------------------------------------------------------------------- |
| GitHub                    | Código público, PRs, CodeQL, Scorecard, Dependabot                                |
| GitHub Actions            | Verificación rápida de cada PR (lint, tipos, pruebas)                             |
| Azure Pipelines           | Build del `.vsix`, auto-escaneo, despliegue a AWS y publicación en el Marketplace |
| Visual Studio Marketplace | Distribución de la extensión (publisher `jcbherre`)                               |
