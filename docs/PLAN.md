# ShiftGuard — Plan maestro (arquitectura, seguridad y desarrollo)

> Estado: **aprobado** el 2026-12-21. Los cambios posteriores se registran como ADR en [adr/](adr/).
> Las decisiones marcadas como **[DECIDIR]** necesitan respuesta del dueño del proyecto.
>
> Documentos relacionados:
>
> - [ARCHITECTURE.md](ARCHITECTURE.md): diagramas completos (contexto, contenedores, despliegue AWS, secuencias, datos, API, estructura).
> - [security/exception-management.md](security/exception-management.md): proceso de excepciones de ciberseguridad.
> - [adr/](adr/): decisiones de arquitectura.
> - [POSTURE.md](POSTURE.md): ampliación a gestión de postura de Azure DevOps (Fase 5).
> - [PROVISIONING.md](PROVISIONING.md): creación de repos, pipelines y permisos según estándar (Fase 5).
> - [METRICS.md](METRICS.md): catálogo de métricas y mediciones.

## 1. Visión

ShiftGuard es una plataforma DevSecOps de código abierto con tres caras:

1. **Extensión de Azure DevOps**: una tarea de pipeline (`ShiftGuard@1`) que ejecuta varios escáneres, normaliza todo a SARIF, aplica una política (severidad de bloqueo + excepciones) y muestra los hallazgos dentro de Azure DevOps.
2. **Backend en AWS**: recibe los reportes de forma autenticada sin llaves (OIDC), los guarda, los envía a Security Hub y los cruza con Amazon Inspector.
3. **Portal web**: consola central para ver la postura de seguridad de todos los repos, gestionar políticas y excepciones con flujo de aprobación, y lanzar escaneos.

Objetivo de portafolio: mostrar cómo se construye una herramienta de seguridad **que a su vez está construida de forma segura** (secure-by-design, mínimo privilegio, cero secretos estáticos, cadena de suministro verificable) y que se puede explicar decisión por decisión.

### Fuera de alcance (por ahora)

- Agentes Windows/macOS (solo Linux en el MVP).
- Multi-tenant SaaS (el portal es _single-tenant_: cada quien despliega el suyo con Terraform).
- Corrección automática de hallazgos.

## 2. Arquitectura

```mermaid
flowchart LR
  subgraph ADO[Azure DevOps]
    P[Pipeline] --> T[Tarea ShiftGuard@1]
    T -->|SARIF adjunto + artifact| B[(Build)]
    B --> TAB[Pestaña ShiftGuard]
    HUB[Hub ShiftGuard del proyecto]
  end

  subgraph AWS
    S3R[(S3 reportes SARIF<br/>cifrado KMS, versionado)]
    EB[EventBridge / Lambda ingest]
    DDB[(DynamoDB<br/>hallazgos, políticas,<br/>excepciones, auditoría)]
    SH[Security Hub]
    INS[Amazon Inspector / ECR]
    API[API Gateway + Lambda BFF]
    CF[CloudFront + S3<br/>portal estático]
  end

  ENTRA[Microsoft Entra ID]
  USER((Usuario))

  T -->|OIDC workload identity<br/>rol IAM temporal| S3R
  S3R --> EB --> DDB
  EB -->|ASFF BatchImportFindings| SH
  INS --> SH
  USER --> CF
  CF --> API
  API -->|OIDC + PKCE, cookie HttpOnly| ENTRA
  API --> DDB
  API -->|token delegado del usuario| ADO
```

### Componentes

| Componente         | Tecnología                                             | Responsabilidad                                                                                                                |
| ------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `tasks/shiftguard` | Node 20, TypeScript, azure-pipelines-task-lib, esbuild | Instalar y ejecutar escáneres, normalizar a SARIF, aplicar política, publicar resultados, enviar a AWS (Fase 3)                |
| `packages/core`    | TypeScript puro, sin I/O                               | Modelo `Finding`, severidad, merge de SARIF, motor de política y excepciones. Lo comparten tarea, UI de la extensión y backend |
| `ui/`              | React + azure-devops-ui + azure-devops-extension-sdk   | Pestaña de resultados del build y hub del proyecto                                                                             |
| `services/api`     | Lambda (Node 20, TS), API Gateway HTTP API             | BFF del portal: sesión, autorización, API REST, llamadas a Azure DevOps en nombre del usuario                                  |
| `services/ingest`  | Lambda                                                 | Procesa SARIF nuevos en S3, guarda en DynamoDB, envía ASFF a Security Hub                                                      |
| `portal/`          | React 19 + Vite + TypeScript                           | Consola web                                                                                                                    |
| `infra/`           | Terraform                                              | Toda la infraestructura de AWS, módulos pequeños, `terraform destroy` limpio                                                   |
| `demo/`            | Dockerfile, deps, Terraform vulnerables                | Prueba de extremo a extremo y capturas                                                                                         |

### Decisión clave: dónde vive el portal (aceptada: opción A)

| Opción                                    | Pros                                                                                                                                                        | Contras                                                                  |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| **A. Portal propio en AWS (recomendada)** | Vista central de varias organizaciones/proyectos; flujo de aprobación de excepciones con auditoría; muestra AppSec completo (auth, RBAC, API, headers, WAF) | Más superficie de ataque que defender; costo bajo pero no cero           |
| B. Solo hub dentro de Azure DevOps        | Sin backend, sin auth propia, cero costo                                                                                                                    | Limitado a un proyecto; sin flujo de aprobación real; menos para mostrar |

Análisis completo, incluida una opción C (hub en ADO + backend en AWS): [ADR 0001](adr/0001-portal-hosting.md). Razón principal: las reglas del proceso de excepciones (separación de funciones, auditoría inmutable, vencimientos) **solo se pueden hacer cumplir en un backend**; un hub sin backend ejecuta la lógica en el navegador, donde el usuario puede saltársela.

Recomendación: **A**, manteniendo además el hub ligero dentro de Azure DevOps (tendencia + "Escanear ahora") para quien no quiera desplegar AWS. El portal **reutiliza el backend de la Fase 3**, así que llega después de ella.

### Decisión clave: excepciones como aceptación formal de riesgo

Las excepciones se **solicitan, aprueban y auditan en el portal** y se reflejan en `shiftguard.yml` mediante un PR. Resumen (detalle en [exception-management.md](security/exception-management.md)):

- Tipos: `false-positive`, `remediation-pending`, `risk-acceptance`.
- Alcance mínimo (fingerprint), sin comodines; siempre con vencimiento según severidad.
- Matriz de aprobación: `SecurityApprover` para low/medium; `SecurityApprover` + `RiskOwner` para high/critical. Nadie aprueba lo suyo.
- En modo Connected, la tarea **verifica** cada excepción del YAML contra el registro central: escribirla a mano no sirve.
- Revalidación diaria (CISA KEV, EPSS, CVSS), avisos de vencimiento, cierre automático al remediar, auditoría inmutable.
- Los secretos reales nunca se exceptúan: se rotan.

## 3. Fases y criterios de aceptación

Cada fase termina con una demo funcionando y un tag `vX.Y.0`.

### Fase 0 — Fundamentos (seguridad del propio proyecto)

- Monorepo con npm workspaces, TypeScript estricto, ESLint, Prettier, EditorConfig.
- `LICENSE` (MIT), `SECURITY.md` (cómo reportar vulnerabilidades), `CONTRIBUTING.md`, `CODEOWNERS`.
- Modelo de amenazas inicial (`docs/security/threat-model.md`) y ADRs (`docs/adr/`).
- Protección de rama `main` en GitHub: PR obligatorio, checks obligatorios, sin force-push, commits firmados.
- Dependabot (npm, Terraform), secret scanning y push protection de GitHub.

**Aceptación:** `npm ci && npm run lint && npm test` pasa en limpio; el repo público tiene las protecciones activas.

### Fase 1 — MVP de la extensión

1. `packages/core`: severidad normalizada, merge de SARIF, motor de política, excepciones con vencimiento. Pruebas unitarias con fixtures reales.
2. Instalador de binarios con versión fija y verificación SHA-256, caché con `azure-pipelines-tool-lib`.
3. Runners de Trivy (dependencias) y Checkov (Terraform + Dockerfile).
4. Tarea `ShiftGuard@1`: inputs, `shiftguard.yml`, gate, resumen markdown en el build, SARIF como adjunto y artifact `CodeAnalysisLogs`.
5. `vss-extension.json` (permiso `vso.build`), empaquetado con `tfx-cli`, publicación privada para `camilobarrientosh`.
6. Visual de hallazgos en el pipeline ([ARCHITECTURE §4.1](ARCHITECTURE.md#41-cómo-se-ven-los-hallazgos-en-el-pipeline)): log con secciones, resumen en la página del run y pestaña "ShiftGuard" con banner del gate, tarjetas por severidad, gráficos, filtros, nuevos vs. existentes, suprimidos visibles y panel de detalle.
7. `demo/` con su `azure-pipelines.yml`.
8. CI de la extensión en Azure DevOps: lint, pruebas, build, `.vsix`, auto-escaneo con ShiftGuard.

**Aceptación:**

- En `dev.azure.com/camilobarrientosh/DevSecOps`, el pipeline del demo falla con `failOnSeverity: high` y pasa con `none`.
- La pestaña muestra los mismos totales que el log de la tarea.
- Una excepción vencida vuelve a bloquear el build.
- Cobertura de `packages/core` ≥ 90 %.

### Fase 2 — Más escáneres y hub

- Gitleaks (secretos) y Opengrep (código y YAML de pipelines, [ADR 0006](adr/0006-code-analysis-engine.md)), mismo patrón de runner.
- Catálogo congelado en **4 herramientas** (Trivy, Checkov, Gitleaks, Opengrep) hasta nueva decisión. Las demás evaluadas (OSV-Scanner, Syft, Hadolint, Kubescape, kube-linter, gosec, Grype, Dockle, cosign) quedan como candidatas; el SBOM CycloneDX se genera con Trivy, sin herramienta nueva.
- Integración con pull requests: comentario con el resumen y _status check_ `shiftguard/gate` (**hecho**, tarea 1.2.0; solo Azure Repos).
- Hub del proyecto: tendencia por repo y severidad (a partir de los adjuntos de builds recientes) y botón "Escanear ahora" (`vso.build_execute`, se agrega aquí y no antes) (**hecho**, 1.4.0, [ADR 0008](adr/0008-hub-build-execute-scope.md)).

- Funcionalidades de valor sin backend ([§3.1](#31-funcionalidades-de-valor-revisión-2026-12-21)): formación por CWE, frescura de escáneres, simulador de política en el hub y detección de cambios materiales en PRs (**hecho**: todas; en PRs, hallazgos nuevos/corregidos frente a la rama destino y `gateOn: new`).

**Aceptación:** el demo detecta un secreto falso y un patrón inseguro de código; "Escanear ahora" encola el pipeline sin PAT.

### Fase 3 — AWS

- Terraform: bucket S3 (KMS, versionado, bloqueo de acceso público, solo TLS), DynamoDB, Lambda de ingesta, Security Hub, rol IAM para el pipeline.
- Service connection de AWS con **workload identity federation (OIDC)**: el pipeline obtiene credenciales temporales; ninguna llave guardada.
- Un paso posterior a la tarea sube el reporte a S3; la Lambda de ingesta guarda los hallazgos y los envía a Security Hub en formato ASFF (`BatchImportFindings`). Decisiones en el [ADR 0009](adr/0009-aws-ingest.md), guía en [AWS.md](AWS.md).
- Cruce con Amazon Inspector para imágenes en ECR (por digest de imagen).

**Aceptación:** `terraform apply` crea todo en minutos y `terraform destroy` lo elimina sin residuos; los hallazgos aparecen en Security Hub; no existe ningún `AWS_ACCESS_KEY_ID` en ADO ni en el repo.

### Fase 4 — Portal web

> Se entrega en tres partes: **4a** consulta (login, dashboard, pipelines y hallazgos), **4b** excepciones y auditoría, **4c** automatización (vencimientos, avisos, KEV/EPSS y KPIs). El [ADR 0010](adr/0010-portal-identity-and-api.md) cambia el login a Cognito, quita API Gateway y los PRs de excepciones, y deja las políticas para la Fase 5.

- Login con Amazon Cognito y MFA; Entra ID se puede federar después.
- Dashboard: postura por proyecto/repo, tendencia, top de reglas, tiempo medio de corrección.
- Explorador de hallazgos con filtros y detalle.
- Excepciones con el proceso completo de [exception-management.md](security/exception-management.md): solicitud tipificada, matriz de aprobación de dos niveles, PR a `shiftguard.yml`, verificación de integridad en el pipeline, revalidación KEV/EPSS, avisos de vencimiento, KPIs de riesgo aceptado.
- Políticas por proyecto (severidad de bloqueo, herramientas) también como PR.
- Enlace a "Escanear ahora" del hub, donde el usuario ya tiene su identidad de Azure DevOps.
- Auditoría: quién hizo qué y cuándo.
- Funcionalidades de valor ([§3.1](#31-funcionalidades-de-valor-revisión-2026-12-21)): inventario "¿dónde usamos X?", campañas de corrección, nota de seguridad A–F y playbook de secretos filtrados.

**Aceptación:** un usuario `Developer` no puede aprobar excepciones y nadie aprueba la suya (403 probado en pruebas); una excepción añadida a mano al YAML sin pasar por el registro no suprime el hallazgo; el portal obtiene A+ en securityheaders.com y pasa un escaneo OWASP ZAP sin hallazgos altos; pruebas e2e con Playwright en verde.

### Fase 5 — ShiftGuard Posture + Blueprints (seguridad de Azure DevOps)

Detalle en [POSTURE.md](POSTURE.md) y [ADR 0004](adr/0004-ado-posture-management.md).

- Recolector de solo lectura (sin secretos), motor de reglas en `packages/core/posture`, políticas como código con editor en el portal (vía PR).
- Paquetes `org-baseline`, CIS Software Supply Chain y OWASP Top 10 CI/CD.
- Paneles de cumplimiento, desvíos y evidencias ([METRICS.md §2.6](METRICS.md#26-postura-de-azure-devops-fase-5)).
- **Blueprints** ([PROVISIONING.md](PROVISIONING.md), [ADR 0005](adr/0005-provisioning-gitops-terraform.md)): autoservicio de repos, pipelines, entornos y permisos desde el portal, mediante PRs a un repo de estado deseado aplicado con Terraform; modelo estándar de permisos, solicitudes de acceso y revisiones periódicas.

**Aceptación:** una política de rama eliminada en un repo aparece como hallazgo en menos de 24 h (o minutos con auditoría en streaming); relajar una regla exige una excepción aprobada; un repo creado con un blueprint cumple el 100 % de `org-baseline` desde el primer minuto.

### Fase 6 — Extras de plataforma

Remediación de postura con plan y aprobación, provenance SLSA, DAST como etapa, sugerencias de corrección asistidas por IA.

### 3.1 Funcionalidades de valor (revisión 2026-12-21)

Salen de comparar ShiftGuard con DefectDojo, Dependency-Track, GitHub Advanced Security, Apiiro y OpenSSF Scorecard. Solo se tomaron las que **no suben el costo** (usan componentes ya planeados) y se pueden demostrar.

| Funcionalidad                      | Qué resuelve                                                              | Cómo                                                                                                                                                                              | Fase  | Esfuerzo | Costo extra                                       |
| ---------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | -------- | ------------------------------------------------- |
| **Formación por CWE**              | Quien recibe el hallazgo no sabe cómo corregirlo                          | Mapa estático CWE → OWASP Cheat Sheet / ASVS en el detalle del hallazgo (solo enlaces `https`)                                                                                    | 2     | S        | 0                                                 |
| **Frescura de escáneres**          | Un escáner o una base de vulnerabilidades viejos dan falsa tranquilidad   | La tarea registra versión y antigüedad de la base de datos de cada escáner; la pestaña y el hub avisan si son viejos. Sin llamadas a APIs externas desde el navegador             | 2     | S        | 0                                                 |
| **Simulador de política**          | Subir el umbral o activar una regla sin saber cuántos builds rompe        | Función pura en `core` que reevalúa los últimos N reportes (adjuntos de builds) con la política propuesta; primero en el hub, luego en el portal antes de abrir el PR             | 2 → 4 | S        | 0                                                 |
| **Cambios materiales en PRs**      | Seguridad no puede revisar todos los PRs                                  | La tarea clasifica el diff (autenticación, criptografía, endpoints, IaC de red, dependencias nuevas, pipelines) y lo indica en el comentario del PR; modo informativo al inicio   | 2 → 4 | M        | 0 (mismo permiso que el comentario del PR)        |
| **"¿Dónde usamos X?"**             | Ante un día cero (log4j, xz) saber en segundos qué repos y builds lo usan | El SBOM CycloneDX de cada build (generado con Trivy) se indexa por `purl` en DynamoDB (solo el último build por repo y rama principal, para acotar tamaño); búsqueda en el portal | 4     | M        | ≈ 0 (cabe en la capa gratuita de DynamoDB, 25 GB) |
| **Campañas de corrección**         | La deuda histórica no baja con un gate que solo mira lo nuevo             | Seguridad define filtro, fecha y equipos; el portal muestra avance y crea work items en lote                                                                                      | 4     | M        | 0                                                 |
| **Nota de seguridad A–F**          | Las métricas sueltas no motivan                                           | Fórmula en `core/metrics`: cobertura, fuera de SLA, KEV abiertos, postura y deuda de excepciones; ranking por equipo, nunca individual ni público                                 | 4     | S–M      | 0                                                 |
| **Playbook de secretos filtrados** | Un secreto no se exceptúa: se rota                                        | Un hallazgo de Gitleaks abre un incidente con checklist (rotar, revocar, purgar historial, revisar accesos), dueño y SLA corto. Nunca se prueba la credencial contra el proveedor | 4     | S–M      | 0                                                 |

**Para más adelante** (valor medio): bandeja personal del desarrollador (cuidando que no se use para culpar), reporte de seguridad por release en Markdown, estados VEX con exportación OpenVEX (con la misma matriz de aprobación de las excepciones), ingesta de SARIF genérico.

**Con costo, solo si se justifica:**

- Ingesta de alertas de **GitHub Advanced Security for Azure DevOps**: la integración es gratis, pero probarla exige licenciar GHAzDO, que se cobra por committer activo al mes (precio de lista del orden de 50 USD sumando Secret Protection y Code Security; confirmar antes). Recomendación: no, salvo que una organización real ya lo tenga.
- **Mapa código → nube** (repo → imagen → servicio expuesto): reutiliza Inspector, ya contemplado en el costo; el esfuerzo (L) es el verdadero costo. Solo una versión mínima en forma de tabla, en la Fase 6.
- Un reporte por release en **PDF** necesitaría un navegador headless en Lambda (más memoria y tiempo); se deja en Markdown.

**Descartadas:** PRs automáticos de actualización (Dependabot/Renovate ya existen), análisis de alcanzabilidad (muy caro por lenguaje), validar secretos en vivo (implica usar credenciales ajenas), aprobar excepciones desde Teams (saca la decisión del portal auditado), recomendaciones de imagen base (requieren base de datos propietaria), multi-tenant, rankings individuales, exportación a un SIEM (Security Hub ya agrega).

## 4. Diseño de seguridad

Marcos de referencia: **NIST SSDF (SP 800-218)** para el ciclo de desarrollo, **OWASP ASVS 5.0 nivel 2** para el portal y la API, **OWASP Top 10** y **API Security Top 10**, **AWS Foundational Security Best Practices** (Security Hub) para la infraestructura, **SLSA** para la cadena de suministro.

### 4.1 Modelo de amenazas (STRIDE resumido)

| Activo / flujo                    | Amenaza                                             | Control                                                                                                                                                                 |
| --------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Binarios de escáneres descargados | Tampering (binario malicioso)                       | Versión fija + SHA-256 en `tools.lock.json`; falla si no coincide; descarga solo por HTTPS desde releases oficiales                                                     |
| Ejecución de escáneres            | Inyección de comandos vía inputs o `shiftguard.yml` | `ToolRunner` con argumentos en arreglo, nunca shell; validación estricta con zod; lista blanca de herramientas                                                          |
| SARIF generado                    | Contenido no confiable (mensajes, rutas, URIs)      | La UI nunca usa `dangerouslySetInnerHTML`; texto plano; enlaces solo `https` hacia el repo; límites de tamaño; rechazo de rutas con `..`                                |
| `shiftguard.yml`                  | Elevación (alguien se auto-aprueba una excepción)   | Cambios por PR con revisores obligatorios y CODEOWNERS; en modo Connected la tarea verifica cada excepción contra el registro central; vencimiento máximo por severidad |
| Pestaña / hub en ADO              | Exceso de permisos                                  | Solo `vso.build` (y `vso.build_execute` en Fase 2); token de corta duración del SDK; sin PAT                                                                            |
| Pipeline → AWS                    | Robo de llaves                                      | OIDC con rol IAM restringido por `sub` (org/proyecto/service connection); permisos solo `s3:PutObject` en un prefijo                                                    |
| Portal: sesión                    | Robo de tokens (XSS)                                | Patrón **BFF**: tokens solo en el servidor; navegador recibe cookie `HttpOnly`, `Secure`, `SameSite=Strict`, `__Host-`; CSP estricta                                    |
| Portal: API                       | Acceso indebido (IDOR, BOLA)                        | Autorización por recurso en cada endpoint; roles de Entra (`Viewer`, `Developer`, `SecurityApprover`, `RiskOwner`, `Admin`); pruebas de autorización automatizadas      |
| Portal: CSRF                      | Acciones no deseadas                                | `SameSite=Strict` + token anti-CSRF en mutaciones + verificación de `Origin`                                                                                            |
| Excepciones                       | Repudio                                             | Tabla de auditoría de solo inserción; IAM sin `DeleteItem/UpdateItem` sobre ella; logs en CloudWatch con retención                                                      |
| API pública                       | Denegación de servicio / abuso de costo             | Throttling de API Gateway, límites de tamaño, concurrencia reservada en Lambda, alarma de presupuesto AWS                                                               |
| Datos en reposo                   | Divulgación                                         | S3 y DynamoDB cifrados con KMS; bloqueo de acceso público; CloudFront con OAC (el bucket nunca es público)                                                              |

El modelo completo, con diagramas de flujo de datos y fronteras de confianza, se escribe en la Fase 0 y se revisa al cierre de cada fase.

### 4.2 Identidad y acceso

- **Usuarios del portal:** Microsoft Entra ID, OAuth 2.0 _authorization code_ + PKCE, flujo hecho por el BFF (recomendación actual de la IETF para aplicaciones en navegador). Roles de aplicación de Entra para RBAC. Separación de funciones: quien solicita una excepción no puede aprobarla.
- **Portal → Azure DevOps:** token delegado del usuario (on-behalf-of). El portal nunca puede hacer más de lo que el usuario ya puede hacer en ADO.
- **Pipeline → AWS:** workload identity federation, sin llaves.
- **Extensión:** token del SDK con los permisos del manifiesto.
- **Cero secretos estáticos** como meta. Si algo inevitable aparece, va a AWS Secrets Manager con rotación, nunca a variables de entorno en texto plano ni al repo.

### 4.3 Portal y API (ASVS L2)

- Cabeceras vía _response headers policy_ de CloudFront: CSP sin `unsafe-inline`, HSTS con preload, `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `frame-ancestors 'none'`.
- Validación de toda entrada con esquemas zod compartidos entre cliente y servidor; respuestas con errores genéricos (sin trazas).
- CORS cerrado al dominio del portal.
- AWS WAF con reglas administradas como **opción** (`enable_waf = true`), apagada por defecto por costo.
- Logs estructurados sin datos sensibles; ID de correlación por petición.

### 4.4 Infraestructura (AWS + Terraform)

- Estado remoto de Terraform en S3 con cifrado y bloqueo nativo de S3; sin estado en el repo.
- IAM por función: cada Lambda con su propio rol de mínimo privilegio.
- Security Hub con el estándar AWS FSBP activado: la propia infraestructura de ShiftGuard se audita.
- `/infra` se escanea con ShiftGuard (Checkov) en el CI: _dogfooding_.
- Etiquetas de costo y alarma de presupuesto (p. ej. 10 USD).
- Todo destruible con `terraform destroy`.

### 4.5 Cadena de suministro del propio proyecto

- `package-lock.json` y `npm ci`; nada de rangos sueltos en producción.
- Versiones fijas de tareas del pipeline y de acciones de GitHub (por SHA).
- SBOM CycloneDX del `.vsix` y del portal en cada release (generado con Trivy).
- Firma del `.vsix` / artefactos con Sigstore cosign y attestation de procedencia.
- OpenSSF Scorecard sobre el repo de GitHub y badge en el README.
- Auto-escaneo: el CI de ShiftGuard ejecuta ShiftGuard sobre sí mismo y falla en `high`.

## 5. Prácticas de desarrollo

| Área            | Práctica                                                                                                                                                        |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ramas           | Trunk-based: ramas cortas `feat/…`, `fix/…`, PR a `main`                                                                                                        |
| Commits         | Conventional Commits; versionado semántico; `CHANGELOG.md` generado                                                                                             |
| Decisiones      | ADR por cada decisión relevante (`docs/adr/0001-…md`)                                                                                                           |
| Calidad         | TS `strict`, ESLint con reglas de seguridad, Prettier, sin `any` en `core`                                                                                      |
| Pruebas         | Pirámide: unitarias (vitest) en `core` ≥ 90 %; integración de runners con binarios reales en CI; e2e del portal con Playwright; pruebas de autorización por rol |
| Seguridad en CI | ShiftGuard (Trivy + Checkov + Gitleaks + Semgrep), `npm audit`, CodeQL en GitHub, ZAP baseline contra el portal desplegado                                      |
| Ambientes       | `dev` (efímero, se crea y destruye) y `prod` (cuenta/región propia), separados por workspace o carpeta de Terraform                                             |
| Releases        | Tag → pipeline publica `.vsix` en el Marketplace (service connection del Marketplace) y despliega portal                                                        |
| Documentación   | README EN/ES, `docs/` con arquitectura, configuración, seguridad y guía de despliegue                                                                           |

## 6. Estructura del repositorio

(Versión resumida; la detallada está en [ARCHITECTURE.md §13](ARCHITECTURE.md#13-estructura-completa-del-repositorio).)

```
ShiftGuard/
├─ .github/                 # dependabot, CODEOWNERS, workflows (CodeQL, Scorecard)
├─ packages/core/           # dominio puro: Finding, severidad, SARIF, política
├─ tasks/shiftguard/        # tarea ShiftGuard@1
├─ ui/                      # pestaña y hub dentro de Azure DevOps
├─ services/
│  ├─ api/                  # BFF del portal (Lambda)
│  └─ ingest/               # ingesta de SARIF → DynamoDB + Security Hub
├─ portal/                  # consola web (React + Vite)
├─ infra/                   # Terraform (módulos + ambientes)
├─ demo/                    # repo vulnerable a propósito
├─ docs/
│  ├─ PLAN.md
│  ├─ adr/
│  ├─ security/             # threat-model.md, controls.md
│  └─ images/
├─ azure-pipelines.yml      # CI/CD de ShiftGuard
├─ shiftguard.yml           # política del auto-escaneo (excluye demo/**)
├─ vss-extension.json
├─ overview.md
├─ SECURITY.md, CONTRIBUTING.md, LICENSE, README.md, README.es.md
```

## 7. Stack y versiones (a fijar en la Fase 0)

| Uso         | Paquete                                                                                                                | Nota                                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Tarea       | `azure-pipelines-task-lib` 5.x, `azure-pipelines-tool-lib` 2.x                                                         | Handler `Node20_1`                                                                                    |
| Validación  | `zod` 4.x, `yaml` 2.x                                                                                                  | `yaml` en modo seguro, sin tags personalizados                                                        |
| Pruebas     | `vitest`                                                                                                               |                                                                                                       |
| Bundle      | `esbuild` (tarea, Lambdas), `webpack` (UI de ADO), `vite` (portal)                                                     |                                                                                                       |
| UI de ADO   | `azure-devops-ui` 2.x, `azure-devops-extension-sdk` 5.x                                                                | `azure-devops-ui` declara React 16 como peer: se valida React 18 en un _spike_; si falla, React 16.14 |
| Portal      | React 19 + Vite 8 (SPA estática), TanStack Router/Query/Table, shadcn/ui + Tailwind 4, Recharts, react-hook-form + zod | Comparativa de 10 frameworks en [ADR 0002](adr/0002-portal-frontend-stack.md)                         |
| Empaquetado | `tfx-cli`                                                                                                              |                                                                                                       |
| IaC         | Terraform ≥ 1.10, proveedor AWS 6.x                                                                                    |                                                                                                       |

## 8. Costo estimado mensual

Supuestos: región `us-east-1`, uso de demo/portafolio (unos pocos usuarios, decenas de builds al mes, menos de 1 GB de datos), dominio de CloudFront. Precios de lista aproximados; confirmar con la AWS Pricing Calculator antes de desplegar.

| Servicio                                            | Uso de demo                                                         | USD/mes aprox. |
| --------------------------------------------------- | ------------------------------------------------------------------- | -------------- |
| CloudFront                                          | < 1 GB y < 100 k peticiones (capa gratuita permanente: 1 TB y 10 M) | 0              |
| S3 (portal + reportes SARIF + estado de Terraform)  | < 1 GB                                                              | 0,05           |
| API Gateway HTTP API                                | < 100 k peticiones (1 USD por millón)                               | 0,10           |
| Lambda (4 funciones)                                | Dentro de la capa gratuita permanente (1 M invocaciones)            | 0              |
| DynamoDB on-demand + PITR                           | < 1 GB, pocas operaciones                                           | 0,10 – 0,30    |
| KMS (1 llave administrada por el cliente)           | 1 USD por llave + peticiones                                        | 1,00           |
| CloudWatch Logs y alarmas                           | Dentro de 5 GB gratis y 10 alarmas                                  | 0 – 0,50       |
| CloudTrail (trail de gestión)                       | El primero es gratis                                                | 0              |
| EventBridge Scheduler, SES, AWS Budgets             | Volúmenes mínimos                                                   | 0 – 0,10       |
| ECR                                                 | Pocas imágenes de demo                                              | 0,10 – 0,50    |
| **Subtotal base**                                   |                                                                     | **≈ 1,5 – 3**  |
| Security Hub (estándar FSBP + ingesta de hallazgos) | Cuenta pequeña                                                      | 2 – 8          |
| Amazon Inspector (escaneo de imágenes en ECR)       | ~0,09 USD por imagen + reescaneos                                   | 0,50 – 2       |
| **Total con servicios de seguridad**                |                                                                     | **≈ 4 – 13**   |
| AWS WAF (opcional)                                  | 1 web ACL + reglas administradas                                    | + 6 – 10       |
| Dominio propio (opcional)                           | Zona Route 53 + dominio prorrateado                                 | + 1,50         |

Lado Microsoft y GitHub: **0 USD** (Azure DevOps con su capa gratuita, Marketplace sin costo de publicación, Entra ID Free, repositorio público en GitHub).

Cómo mantenerlo bajo:

- Ambiente `dev` efímero: `terraform destroy` cuando no se usa.
- Security Hub e Inspector se activan con variables (`enable_security_hub`, `enable_inspector`) solo para demos; ambos tienen prueba gratuita.
- Alarma de presupuesto en 10 USD.
- Las cuentas nuevas de AWS reciben créditos iniciales, que cubren varios meses de este uso.

## 9. Riesgos

| Riesgo                                                                                                     | Mitigación                                                              |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Checkov OSS no trae severidad sin API key                                                                  | Mapa propio de severidad por regla + valor por defecto configurable     |
| `azure-devops-ui` atado a React antiguo                                                                    | Spike temprano; plan B con React 16.14                                  |
| Las llamadas del navegador a la REST de Azure DevOps pueden no permitir CORS                               | El BFF hace esas llamadas desde el servidor (ya es el diseño)           |
| La organización `camilobarrientosh` puede estar respaldada por cuenta Microsoft personal y no por Entra ID | Verificar; si hace falta, conectar la org a un tenant de Entra gratuito |
| Costo de Security Hub/Inspector                                                                            | Activar solo en demos y destruir después; documentado                   |

## 10. Decisiones tomadas

| #   | Decisión                  | Resultado                                                                                                |
| --- | ------------------------- | -------------------------------------------------------------------------------------------------------- |
| 1   | Dónde vive el portal      | **A. Portal propio en AWS** + hub ligero en ADO ([ADR 0001](adr/0001-portal-hosting.md))                 |
| 2   | Framework del portal      | **React 19 + Vite, SPA estática** ([ADR 0002](adr/0002-portal-frontend-stack.md))                        |
| 3   | Orden de fases            | 0 → 1 → 2 → 3 → 4                                                                                        |
| 4   | Dominio del portal        | Dominio de CloudFront al inicio; dominio propio opcional después (`custom_domain`)                       |
| 5   | Runtime de la tarea       | Handler `Node24` con `Node20_1` de respaldo para agentes antiguos ([ADR 0003](adr/0003-node-runtime.md)) |
| 6   | Agentes                   | Solo Linux en el MVP                                                                                     |
| 7   | Publisher del Marketplace | `jcbherre`                                                                                               |
| 8   | Organización de pruebas   | `https://dev.azure.com/camilobarrientosh/DevSecOps`                                                      |

Pendiente para la Fase 4: confirmar si la organización de ADO está conectada a un tenant de Entra ID.
