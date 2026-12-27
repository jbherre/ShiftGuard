# ShiftGuard — Arquitectura

[English](ARCHITECTURE.md) · **Español**

> Documento complementario de [PLAN.es.md](PLAN.es.md). Describe cómo funciona el sistema completo (Fases 1 a 4): componentes, flujos, datos, identidades, fronteras de confianza y estructura del código.
> La gestión de excepciones tiene su propio documento: [security/exception-management.es.md](security/exception-management.es.md).

> **Construido y planeado:** las secciones 2, 3, 6, 11, 12 y 13 describen lo que existe hoy. Las demás incluyen diseño de fases futuras. Donde difieran, mandan los [ADR](README.es.md#decisiones-técnicas), en especial el [0010](adr/0010-portal-identity-and-api.es.md) y el [0011](adr/0011-shared-interface.es.md).

## 0. Modos de operación

ShiftGuard funciona en dos modos, para que la extensión sea útil sin desplegar nada en AWS:

| Modo           | Qué incluye                                                                                      | Para quién                           |
| -------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------ |
| **Standalone** | Tarea + pestaña + hub en Azure DevOps. Excepciones en el repositorio central `shiftguard-config` | Cualquier usuario del Marketplace    |
| **Connected**  | Todo lo anterior + backend AWS + portal web + registro central de excepciones con aprobación     | Equipos que quieren gobierno central |

La entrada `governance` de la tarea dice de dónde salen las excepciones: `azure-devops` en modo Standalone, `aws` en modo Connected, o `none` (por defecto), que no aplica ninguna ([ADR 0015](adr/0015-central-exceptions.es.md)).

## 1. Contexto (C4 nivel 1)

```mermaid
flowchart TB
  dev["👩‍💻 Desarrollador<br/>sube código, pide excepciones"]
  sec["🛡️ Equipo de seguridad<br/>aprueba excepciones, define políticas"]
  lead["📊 Líder / CISO<br/>ve postura y riesgo aceptado"]

  sg["<b>ShiftGuard</b><br/>escaneo, política, excepciones,<br/>portal de gobierno"]

  ado["Azure DevOps<br/>repos, pipelines, PRs"]
  cognito["Amazon Cognito<br/>usuarios, MFA y roles"]
  aws["Servicios de seguridad AWS<br/>Security Hub, Inspector, ECR"]
  feeds["Fuentes públicas<br/>releases de escáneres, CISA KEV, EPSS"]

  dev --> ado
  dev --> sg
  sec --> sg
  lead --> sg
  sg <--> ado
  sg --> cognito
  sg --> aws
  sg --> feeds
```

## 2. Contenedores (C4 nivel 2)

```mermaid
flowchart LR
  subgraph ADO["Azure DevOps"]
    direction TB
    TASK["Tarea ShiftGuard@1<br/>Node 24"]
    TOOLS["Escáneres<br/>Trivy, Checkov, Gitleaks, Opengrep"]
    BUILD[("Build<br/>reporte adjunto y SARIF")]
    TAB["Pestaña del build"]
    HUB["Hub del proyecto"]
    TASK --> TOOLS
    TASK --> BUILD
    TAB --> BUILD
    HUB --> BUILD
  end

  subgraph AWS["AWS, opcional"]
    direction TB
    RPT[("S3 reportes")]
    ING["Lambda ingest"]
    DDB[("DynamoDB")]
    SH["Security Hub"]
    API["Lambda api"]
    CF["CloudFront"]
    WEB[("S3 páginas")]
    COG["Cognito"]
    RPT -->|evento| ING
    ING --> DDB
    ING -->|ASFF| SH
    API --> DDB
    API -->|OIDC con PKCE| COG
    CF --> WEB
    CF -->|/api/*| API
  end

  TASK -->|credenciales temporales| RPT
  USER["Navegador<br/>portal en React"] --> CF
```

El código se reparte así:

```mermaid
flowchart TB
  CORE["packages/core<br/>hallazgos, política, excepciones, arreglos"]
  DESIGN["packages/design<br/>componentes, temas, textos"]
  TASK["tasks/shiftguard"] --> CORE
  INGEST["services/ingest"] --> CORE
  API["services/api"] --> CORE
  DESIGN --> CORE
  UI["ui<br/>pestaña y hub"] --> DESIGN
  PORTAL["portal"] --> DESIGN
  PORTAL -.->|solo tipos| API
```

`core` no hace entrada ni salida: la regla que detiene un build es la misma en el agente, en el navegador y en la API.

### Responsabilidades

| Contenedor           | Hace                                                                              | No hace                                                 |
| -------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Tarea `ShiftGuard@1` | Instala escáneres verificados, ejecuta, normaliza, aplica la política y publica   | No guarda credenciales ni aprueba excepciones           |
| Pestaña y hub        | Muestran el build y el proyecto, simulan políticas y encolan escaneos             | No llaman a AWS ni usan PAT                             |
| `ingest`             | Valida el reporte, actualiza el estado de cada hallazgo y lo envía a Security Hub | No ejecuta nada del contenido del reporte               |
| `api`                | Login, sesión, permisos y consultas                                               | No entrega tokens al navegador ni actúa en Azure DevOps |
| Portal               | Muestra todos los pipelines y simula arreglos                                     | No guarda datos, salvo el idioma y el tema              |

## 3. Despliegue en AWS

Qué hace cada servicio, su costo y su capacidad: [AWS.es.md](AWS.es.md#servicios-que-usa).

```mermaid
flowchart TB
  OIDC["Proveedor OIDC de Azure DevOps"] --> ROLE["Rol del pipeline<br/>solo subir reportes"]
  ROLE --> S3R[("S3 reportes<br/>90 días")]
  S3R -->|ObjectCreated| ING["Lambda ingest"]
  ING -.->|tras 2 reintentos| DLQ["SQS fallos<br/>14 días"]
  ING --> T[("DynamoDB<br/>scans, findings, pipelines, sessions")]
  ING --> SH["Security Hub"]
  CF["CloudFront<br/>CSP, HSTS"] --> S3W[("S3 páginas")]
  CF -->|firma OAC| API["Lambda api"]
  API --> T
  API --> SSM["SSM configuración"]
  API --> COG["Cognito<br/>MFA obligatorio"]
  KMS["KMS<br/>clave propia"] -.cifra.-> S3R
  KMS -.cifra.-> T
```

- El portal y la API comparten origen, así que la cookie de sesión es `SameSite=Strict` y no hace falta CORS.
- Los buckets nunca son públicos y la API rechaza lo que no venga firmado por CloudFront.
- Cada Lambda tiene su propio rol con los permisos mínimos.

## 4. Flujo: ejecución en el pipeline

```mermaid
sequenceDiagram
  autonumber
  participant P as Pipeline
  participant T as ShiftGuard@1
  participant C as Caché del agente
  participant GH as Releases oficiales
  participant S as Escáneres
  participant A as AWS (Connected)
  participant B as Build ADO

  P->>T: inputs (tools, failOnSeverity, governance)
  T->>T: lee y valida shiftguard.yml (zod)
  loop por herramienta
    T->>C: ¿binario en caché?
    alt no está
      T->>GH: descarga versión fija (HTTPS)
      T->>T: verifica SHA-256 de tools.lock.json
      T->>C: guarda en caché
    end
    T->>S: ejecuta con argumentos en arreglo (sin shell)
    S-->>T: SARIF de la herramienta
  end
  T->>T: normaliza severidad y fingerprints, merge en un SARIF
  opt modo Connected
    T->>A: OIDC → credenciales temporales (rol IAM)
    T->>A: GET /pipeline/exceptions?repo=… (SigV4)
    A-->>T: excepciones aprobadas y vigentes
  end
  T->>T: aplica excepciones → suppressions[] (SARIF nativo)
  T->>T: evalúa gate: hallazgos no suprimidos ≥ failOnSeverity
  T->>B: adjunto shiftguard-sarif + artifact CodeAnalysisLogs + resumen markdown
  opt modo Connected
    T->>A: PutObject s3://reports/org/proyecto/repo/buildId.sarif
  end
  T-->>P: Succeeded / SucceededWithIssues / Failed
```

Reglas del gate:

- `none`: nunca falla (modo solo reporte); si hay hallazgos, termina en _SucceededWithIssues_.
- `medium | high | critical`: falla si existe al menos un hallazgo **no suprimido** con severidad igual o mayor.
- Excepción vencida, revocada o sin respaldo en el registro (modo Connected) ⇒ **no suprime** y se marca en el log.

### 4.1 Cómo se ven los hallazgos en el pipeline

Los hallazgos se muestran en cuatro lugares, de lo más rápido a lo más detallado:

| Lugar                                                  | Qué muestra                                                                                                                           | Cómo se genera                                          |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **Log de la tarea**                                    | Secciones plegables por herramienta (`##[group]`), tabla de totales por severidad, resultado del gate en color y la política efectiva | `console` + comandos de logging de ADO                  |
| **Resumen de la ejecución** (página principal del run) | Tarjeta con el estado del gate, totales con insignias de color, top 5 de hallazgos críticos/altos y un enlace a la pestaña            | Markdown subido con `##vso[task.uploadsummary]`         |
| **Pestaña "ShiftGuard"**                               | La vista completa (ver abajo)                                                                                                         | `ui/` con `packages/design`, leyendo el reporte adjunto |
| **Pull request** (Fase 2)                              | Comentario con el resumen y un _status check_ que bloquea el merge                                                                    | REST de ADO con `System.AccessToken`                    |

![Pestaña ShiftGuard](images/build-tab.png)

- **Una fila por archivo y una celda por hallazgo.** Lo que queda a la izquierda del poste detiene el build.
- **Arreglos primero:** los hallazgos se agrupan por el cambio que los cierra.
- **Nuevos y existentes:** en un pull request se marca lo que introdujo el cambio, comparando fingerprints con la rama destino.
- **Suprimidos visibles:** se filtran por estado y muestran quién aprobó la excepción y hasta cuándo.
- **Accesibilidad:** la severidad usa color, forma y texto, y todo funciona con teclado.

## 5. Flujo: ingesta en AWS

```mermaid
sequenceDiagram
  autonumber
  participant S3 as S3 reports
  participant I as λ ingest
  participant D as DynamoDB
  participant SH as Security Hub
  participant IN as Inspector

  S3->>I: ObjectCreated (clave del reporte)
  I->>S3: GetObject (límite de tamaño, validación de esquema SARIF)
  I->>I: convierte a modelo Finding (packages/core)
  I->>D: upsert scan + findings por fingerprint
  I->>D: hallazgos ausentes en este escaneo → estado "fixed"
  I->>D: excepciones cuyo hallazgo desapareció → "closed-remediated"
  I->>SH: BatchImportFindings (ASFF, lotes de 100)
  opt el pipeline construyó una imagen y la subió a ECR
    I->>IN: ListFindings por digest de imagen
    I->>D: enlaza hallazgos de Inspector con el scan
  end
```

## 6. Flujo: login en el portal

```mermaid
sequenceDiagram
  autonumber
  participant U as Navegador
  participant CF as CloudFront
  participant A as Lambda api
  participant C as Cognito
  participant D as DynamoDB sessions

  U->>CF: GET /
  CF-->>U: páginas estáticas con CSP estricta
  U->>A: GET /api/auth/login
  A->>A: genera state, nonce y code_verifier (PKCE)
  A-->>U: 302 a Cognito y cookie del intento
  U->>C: contraseña y código MFA
  C-->>U: 302 /api/auth/callback con el código
  U->>A: callback
  A->>C: canjea código y code_verifier
  C-->>A: id_token
  A->>A: valida firma, emisor, audiencia y nonce, lee los roles
  A->>D: guarda el hash de la sesión
  A-->>U: cookie __Host- (HttpOnly, Secure, SameSite=Strict)
  Note over U,A: El navegador nunca recibe un token y la API los descarta
```

En cada petición, la cookie lleva a la sesión, la sesión a los roles y los roles al permiso. Las que cambian algo exigen además una cabecera anti-CSRF y un `Origin` válido.

## 7. Flujo: "Escanear ahora"

```mermaid
sequenceDiagram
  participant U as Usuario
  participant H as Hub ADO o Portal
  participant ADO as REST Azure DevOps

  alt desde el Hub (dentro de ADO)
    U->>H: clic
    H->>H: SDK.getAccessToken() (scope vso.build_execute)
    H->>ADO: POST /pipelines/{id}/runs
  else desde el Portal
    U->>H: clic
    H->>H: api-bff obtiene token OBO para Azure DevOps
    H->>ADO: POST /pipelines/{id}/runs (con la identidad del usuario)
  end
  ADO-->>U: run encolado (si el usuario tiene permiso en ADO)
```

En ambos casos se actúa **con la identidad del usuario**: ShiftGuard nunca tiene más permisos que la persona que hace clic.

## 8. Identidades y permisos

| Identidad               | Dónde                         | Permisos                                                                                                                | Credencial                                                                   |
| ----------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Usuario del portal      | Entra ID                      | Rol de aplicación: `Viewer`, `Developer`, `SecurityApprover`, `RiskOwner`, `Admin`                                      | Login interactivo + MFA                                                      |
| Extensión (pestaña/hub) | Azure DevOps                  | `vso.build` (Fase 1), `vso.build_execute` (Fase 2)                                                                      | Token del SDK, corta duración                                                |
| Pipeline                | IAM rol `shiftguard-pipeline` | `s3:PutObject` en `reports/<org>/<proyecto>/*`; `execute-api:Invoke` en `GET /pipeline/*`                               | OIDC workload identity federation, `sub` restringido a la service connection |
| `api-bff`               | IAM                           | DynamoDB CRUD en sus tablas; `audit` solo `PutItem`; `kms:Decrypt/Encrypt`                                              | Rol de ejecución                                                             |
| `api-bff` → Entra       | App registration confidencial | OBO hacia Azure DevOps                                                                                                  | Federated credential (preferido) o certificado en Secrets Manager            |
| `ingest`                | IAM                           | `s3:GetObject` en reportes; DynamoDB escritura; `securityhub:BatchImportFindings`; `inspector2:ListFindings`            | Rol de ejecución                                                             |
| `scheduler`             | IAM                           | DynamoDB lectura de solicitudes y su tabla de avisos; Cognito `ListUsersInGroup`; `ses:SendEmail` solo con el remitente | Rol de ejecución                                                             |

### Matriz de roles del portal

| Acción                       | Viewer | Developer | SecurityApprover |      RiskOwner       | Admin |
| ---------------------------- | :----: | :-------: | :--------------: | :------------------: | :---: |
| Ver dashboard y hallazgos    |   ✔    |     ✔     |        ✔         |          ✔           |   ✔   |
| Solicitar excepción          |        |     ✔     |        ✔         |                      |       |
| Aprobar excepción low/medium |        |           |        ✔         |                      |       |
| Aprobar excepción high       |        |           |     ✔ (1.º)      |       ✔ (2.º)        |       |
| Aprobar excepción critical   |        |           |     ✔ (1.º)      | ✔ (2.º, obligatorio) |       |
| Revocar excepción            |        |           |        ✔         |          ✔           |       |
| Editar políticas             |        |           |                  |                      |   ✔   |
| Ver auditoría                |        |           |        ✔         |          ✔           |   ✔   |

Nadie puede aprobar su propia solicitud. `Admin` administra la plataforma pero **no** aprueba riesgos (separación de funciones).

## 9. Fronteras de confianza

```mermaid
flowchart LR
  subgraph Z0["Zona 0 · No confiable"]
    SRC["Código del repo"]
    SARIF["Salida de escáneres"]
    BROWSER["Navegador del usuario"]
  end
  subgraph Z1["Zona 1 · Agente de build (efímero)"]
    TASK["ShiftGuard@1"]
  end
  subgraph Z2["Zona 2 · Borde AWS"]
    CF["CloudFront / WAF"]
    APIGW["API Gateway"]
  end
  subgraph Z3["Zona 3 · Lógica y datos AWS"]
    L["Lambdas"]
    D[("DynamoDB / S3")]
  end
  subgraph Z4["Zona 4 · Proveedores de identidad"]
    ENTRA["Entra ID"]
    ADOID["Emisor OIDC de Azure DevOps"]
  end

  SRC -->|"① se escanea, nunca se ejecuta"| TASK
  SARIF -->|"② se valida y sanea"| TASK
  TASK -->|"③ SigV4 con credenciales temporales"| APIGW
  BROWSER -->|"④ cookie de sesión + CSRF"| CF
  CF --> APIGW --> L --> D
  ADOID -.->|"⑤ confianza federada"| TASK
  ENTRA -.->|"⑥ tokens validados en el BFF"| L
```

Cada flecha numerada que cruza una zona tiene controles en el [modelo de amenazas](PLAN.es.md#41-modelo-de-amenazas-stride-resumido).

## 10. Modelo de datos

Tablas DynamoDB separadas por entidad (más fácil de explicar y de limitar con IAM que una sola tabla). Todas on-demand, con cifrado KMS y PITR.

```mermaid
erDiagram
  REPOSITORY ||--o{ SCAN : tiene
  SCAN ||--o{ FINDING_OCCURRENCE : produce
  FINDING ||--o{ FINDING_OCCURRENCE : aparece_en
  REPOSITORY ||--o{ FINDING : acumula
  FINDING ||--o| EXCEPTION : cubierto_por
  EXCEPTION ||--o{ APPROVAL : requiere
  EXCEPTION ||--o{ AUDIT_EVENT : registra
  POLICY ||--o{ REPOSITORY : aplica_a

  REPOSITORY {
    string repoId PK "org/proyecto/repo"
    string defaultBranch
    string owningTeam
    string criticality "tier-1..3"
    bool internetFacing
  }
  SCAN {
    string scanId PK
    string repoId
    string buildId
    string commit
    string branch
    datetime startedAt
    map totals "por severidad"
    string gateResult
    string sarifS3Key
  }
  FINDING {
    string fingerprint PK "estable entre escaneos"
    string repoId
    string tool
    string ruleId
    string severity
    string cve "opcional"
    float epss "opcional"
    bool kev
    string file
    int line
    string status "open | suppressed | fixed"
    datetime firstSeen
    datetime lastSeen
  }
  EXCEPTION {
    string exceptionId PK "EXC-2026-0001"
    string repoId
    string scopeType "fingerprint | rule+path | package+version"
    string scopeValue
    string type "false-positive | risk-acceptance | remediation-pending"
    string status "ver máquina de estados"
    string severityAtRequest
    string justification
    string compensatingControls
    string remediationPlan
    string ticketUrl
    string requestedBy
    datetime expiresAt
    int renewals
    string prUrl
  }
  APPROVAL {
    string exceptionId PK
    int level "1 o 2"
    string approver
    string decision "approved | rejected | changes-requested"
    string comment
    datetime at
  }
  AUDIT_EVENT {
    string eventId PK
    string actor
    string action
    string target
    map before
    map after
    datetime at
    string requestId
  }
  POLICY {
    string scope PK "org | proyecto | repo"
    string failOnSeverity
    list tools
    map maxExceptionDays
  }
```

## 11. API del portal (`/api`)

| Método | Ruta                            | Requiere           | Devuelve                                                   |
| ------ | ------------------------------- | ------------------ | ---------------------------------------------------------- |
| GET    | `/auth/login`, `/auth/callback` | —                  | Inicio y fin del login                                     |
| GET    | `/auth/me`                      | Sesión             | Correo, roles y token anti-CSRF                            |
| POST   | `/auth/logout`                  | Sesión y anti-CSRF | Dirección para cerrar sesión en Cognito                    |
| GET    | `/overview`                     | Cualquier rol      | Carriles, arreglos, tendencia, tiempos y próximos a vencer |
| GET    | `/pipelines`                    | Cualquier rol      | Pipelines con su último resultado                          |
| GET    | `/pipeline`                     | Cualquier rol      | Un pipeline y sus arreglos                                 |
| GET    | `/scans`                        | Cualquier rol      | Escaneos de un pipeline                                    |
| GET    | `/findings`                     | Cualquier rol      | Hallazgos con filtros, agrupados por arreglo o en páginas  |
| GET    | `/finding`                      | Cualquier rol      | Un hallazgo con su detalle                                 |

Los tipos salen de `services/api` y el portal los importa: si uno cambia, el otro deja de compilar. Las rutas de excepciones y auditoría llegan con la entrega 4b.

## 12. Portal: pantallas

```mermaid
flowchart LR
  LOGIN["Login"] --> HOME["Resumen<br/>carriles, arreglos,<br/>tendencia y plazos"]
  HOME --> LIST["Pipelines"]
  LIST --> ONE["Un pipeline<br/>arreglos y últimos escaneos"]
  HOME --> FIND["Hallazgos<br/>filtros en la dirección"]
  FIND --> PANEL["Panel del hallazgo<br/>cómo arreglarlo"]
  ONE --> PANEL
  FIND -.-> NEXT["4b: excepciones y auditoría"]
```

Guía con imágenes: [PORTAL.es.md](PORTAL.es.md).

## 13. Estructura del repositorio

```text
ShiftGuard/
├─ packages/
│  ├─ core/        # dominio puro: SARIF, severidad, política, excepciones, arreglos, métricas
│  ├─ design/      # interfaz compartida: componentes, temas, movimiento, textos
│  └─ updater/     # bot que actualiza los escáneres
├─ tasks/shiftguard/   # tarea ShiftGuard@1
├─ ui/             # pestaña del build y hub
├─ portal/
│  ├─ src/         # páginas, rutas y cliente de la API
│  ├─ dev/         # API local con datos de ejemplo
│  ├─ e2e/         # pruebas en navegador y accesibilidad
│  └─ screenshots/ # imágenes de esta documentación
├─ services/
│  ├─ ingest/      # reporte → DynamoDB y Security Hub
│  └─ api/         # login, permisos y consultas
├─ infra/          # Terraform: storage, ingest, identity, api, portal…
├─ demo/           # aplicación vulnerable a propósito
├─ design/         # prototipo aprobado de la interfaz
└─ docs/
```

## 14. CI/CD de ShiftGuard

```mermaid
flowchart LR
  PR["PR a main"] --> V["Validar<br/>lint · typecheck · tests<br/>cobertura core ≥ 90 %"]
  V --> SEC["Seguridad<br/>ShiftGuard sobre sí mismo<br/>npm audit · terraform validate"]
  SEC --> BLD["Build<br/>esbuild tarea, Lambdas y UI<br/>vite portal"]
  BLD --> PKG["Empaquetar<br/>tfx → .vsix<br/>SBOM CycloneDX"]
  PKG --> MAIN{"¿main?"}
  MAIN -->|sí| DEV["Desplegar dev<br/>terraform apply<br/>vsix privado"]
  DEV --> E2E["E2E Playwright<br/>ZAP baseline"]
  E2E --> TAG{"¿tag vX.Y.Z?"}
  TAG -->|sí| APPR["Aprobación manual<br/>(environment prod)"]
  APPR --> PROD["Marketplace + prod<br/>firma cosign + provenance"]
```
