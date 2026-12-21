# ShiftGuard — Tecnologías

Versiones vigentes a diciembre de 2026. Se fijan exactas en los `package.json` y en `tools.lock.json`, y Dependabot las actualiza.

## Lenguajes y runtime

| Tecnología      | Versión                             | Dónde                        | Por qué                                                                                                                             |
| --------------- | ----------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript      | 6.0                                 | Todo el código               | Tipado estricto; un solo lenguaje para tarea, UI, backend y portal. Se usa 6.0 y no 7.x porque `typescript-eslint` aún no soporta 7 |
| Node.js         | 24 LTS (respaldo 20 en la tarea)    | Tarea, Lambdas, tooling      | Node 20 ya no tiene soporte ([ADR 0003](adr/0003-node-runtime.md))                                                                  |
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

## UI dentro de Azure DevOps (`ui/`)

| Librería                                                        | Uso                                                                      |
| --------------------------------------------------------------- | ------------------------------------------------------------------------ |
| React                                                           | Componentes de la pestaña y el hub                                       |
| `azure-devops-ui` 2.x                                           | Componentes nativos de ADO (tabla, filtros, tarjetas, tema claro/oscuro) |
| `azure-devops-extension-sdk` 5.x + `azure-devops-extension-api` | Contexto del build, token de corta duración, REST de ADO                 |
| webpack                                                         | Bundle de la UI (camino documentado por `azure-devops-ui`)               |
| `tfx-cli`                                                       | Empaquetado y publicación del `.vsix`                                    |

## Backend en AWS (`services/`, Fase 3–4)

| Servicio                        | Uso                                                              |
| ------------------------------- | ---------------------------------------------------------------- |
| AWS Lambda (`nodejs24.x`)       | `api-bff`, `pipeline-api`, `ingest`, `scheduler`                 |
| API Gateway HTTP API            | Entrada de la API, throttling, autorización IAM para el pipeline |
| DynamoDB (on-demand)            | Hallazgos, escaneos, excepciones, políticas, auditoría, sesiones |
| S3                              | Reportes SARIF, estáticos del portal, estado de Terraform        |
| CloudFront (+ WAF opcional)     | Entrada del portal, cabeceras de seguridad                       |
| KMS                             | Cifrado de datos y de tokens de sesión                           |
| EventBridge Scheduler           | Vencimientos, revalidación KEV/EPSS, avisos                      |
| SES / webhook de Teams          | Notificaciones                                                   |
| Security Hub (ASFF)             | Hallazgos centralizados + auditoría de la propia cuenta (FSBP)   |
| Amazon Inspector + ECR          | Vulnerabilidades de imágenes de contenedor                       |
| IAM OIDC provider               | Pipeline → AWS sin llaves (workload identity federation)         |
| CloudWatch, CloudTrail, Budgets | Observabilidad, auditoría y control de costo                     |

## Portal web (`portal/`, Fase 4) — ver [ADR 0002](adr/0002-portal-frontend-stack.md)

| Librería                           | Uso                                                 |
| ---------------------------------- | --------------------------------------------------- |
| React 19 + Vite 8                  | SPA estática                                        |
| TanStack Router / Query / Table    | Rutas tipadas, datos del servidor, tablas grandes   |
| shadcn/ui (Radix) + Tailwind CSS 4 | Componentes accesibles, CSS estático (CSP estricta) |
| Recharts                           | Gráficos                                            |
| react-hook-form + zod              | Formularios con los mismos esquemas del backend     |
| i18next                            | Español / inglés                                    |

## Identidad

| Tecnología                   | Uso                                                         |
| ---------------------------- | ----------------------------------------------------------- |
| Microsoft Entra ID           | Login del portal (OIDC + PKCE vía BFF), roles de aplicación |
| Workload identity federation | Azure DevOps → AWS y backend → Entra, sin secretos          |
| Token del SDK de ADO         | Pestaña y hub, sin PAT                                      |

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
