# ShiftGuard — Arquitectura

> Documento complementario de [PLAN.md](PLAN.md). Describe cómo funciona el sistema completo (Fases 1 a 4): componentes, flujos, datos, identidades, fronteras de confianza y estructura del código.
> La gestión de excepciones tiene su propio documento: [security/exception-management.md](security/exception-management.md).

> **Cambios de la Fase 4:** el portal usa Cognito en lugar de Entra ID, una Lambda con URL firmada en lugar de API Gateway y un registro propio de excepciones sin PR. Donde este documento difiera, manda el [ADR 0010](adr/0010-portal-identity-and-api.md).

## 0. Modos de operación

ShiftGuard funciona en dos modos, para que la extensión sea útil sin desplegar nada en AWS:

| Modo           | Qué incluye                                                                                               | Para quién                           |
| -------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| **Standalone** | Tarea + pestaña + hub en Azure DevOps. Política y excepciones solo en `shiftguard.yml` (revisadas por PR) | Cualquier usuario del Marketplace    |
| **Connected**  | Todo lo anterior + backend AWS + portal web + registro central de excepciones con aprobación              | Equipos que quieren gobierno central |

La tarea detecta el modo por un input (`awsServiceConnection`). Si no hay conexión, se comporta en modo Standalone.

## 1. Contexto (C4 nivel 1)

```mermaid
flowchart TB
  dev["👩‍💻 Desarrollador<br/>sube código, pide excepciones"]
  sec["🛡️ Equipo de seguridad<br/>aprueba excepciones, define políticas"]
  lead["📊 Líder / CISO<br/>ve postura y riesgo aceptado"]

  sg["<b>ShiftGuard</b><br/>escaneo, política, excepciones,<br/>portal de gobierno"]

  ado["Azure DevOps<br/>repos, pipelines, PRs"]
  entra["Microsoft Entra ID<br/>identidad y roles"]
  aws["Servicios de seguridad AWS<br/>Security Hub, Inspector, ECR"]
  feeds["Fuentes públicas<br/>releases de escáneres, CISA KEV, EPSS"]

  dev --> ado
  dev --> sg
  sec --> sg
  lead --> sg
  sg <--> ado
  sg --> entra
  sg --> aws
  sg --> feeds
```

## 2. Contenedores (C4 nivel 2)

```mermaid
flowchart LR
  subgraph ADO["Azure DevOps (organización del cliente)"]
    direction TB
    PIPE["Pipeline YAML"]
    TASK["Tarea ShiftGuard@1<br/>Node 20 · TypeScript"]
    TOOLS["Escáneres<br/>Trivy · Checkov · Gitleaks · Semgrep"]
    BUILD[("Build<br/>adjuntos + artifact SARIF")]
    TAB["Pestaña ShiftGuard<br/>React · azure-devops-ui"]
    HUB["Hub ShiftGuard<br/>tendencia + Escanear ahora"]
    REPO[("Repo<br/>código + shiftguard.yml")]
    PIPE --> TASK --> TOOLS
    TASK --> BUILD
    TAB --> BUILD
    HUB --> BUILD
    TASK --> REPO
  end

  subgraph AWS["AWS (cuenta de seguridad)"]
    direction TB
    CF["CloudFront<br/>+ WAF opcional"]
    WEB[("S3 portal<br/>estáticos")]
    APIGW["API Gateway HTTP API"]
    BFF["Lambda api-bff<br/>sesión, RBAC, API REST"]
    PAPI["Lambda pipeline-api<br/>verificación de excepciones"]
    RPT[("S3 reportes<br/>SARIF crudos")]
    ING["Lambda ingest"]
    JOBS["Lambda scheduler<br/>vencimientos, KEV, notificaciones"]
    DDB[("DynamoDB<br/>findings · scans · exceptions<br/>policies · audit · sessions")]
    SH["Security Hub"]
    INSP["Inspector + ECR"]
    KMS["KMS"]
    SES["SES / webhook Teams"]
  end

  PORTAL["Portal web<br/>React 19 · Vite (SPA estática)"]
  ENTRA["Entra ID"]

  PORTAL -.servido por.-> CF
  CF --> WEB
  CF -->|/api/*| APIGW
  APIGW --> BFF
  APIGW -->|IAM SigV4| PAPI
  BFF --> DDB
  BFF -->|OIDC + OBO| ENTRA
  BFF -->|REST en nombre del usuario| ADO
  TASK -->|OIDC → rol IAM temporal| RPT
  TASK -->|SigV4| APIGW
  RPT -->|evento| ING
  ING --> DDB
  ING -->|ASFF| SH
  INSP --> SH
  ING -->|consulta por digest| INSP
  JOBS --> DDB
  JOBS --> SES
  PAPI --> DDB
  KMS -.cifra.-> RPT
  KMS -.cifra.-> DDB
```

### Responsabilidades

| Contenedor           | Hace                                                                                                                        | No hace                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Tarea `ShiftGuard@1` | Instala escáneres verificados, ejecuta, normaliza SARIF, aplica política, publica, sube a AWS                               | No guarda credenciales, no aprueba excepciones |
| Pestaña / Hub        | Muestran resultados del build y la tendencia, encolan escaneos                                                              | No llaman a AWS; no usan PAT                   |
| `api-bff`            | Login, sesión, autorización por rol y recurso, CRUD de excepciones y políticas, abre PRs                                    | No guarda tokens en el navegador               |
| `pipeline-api`       | Responde a la tarea qué excepciones están aprobadas y vigentes para un repo                                                 | No es accesible para usuarios humanos          |
| `ingest`             | Parsea SARIF, deduplica por fingerprint, actualiza estado de hallazgos, envía a Security Hub, cierra excepciones remediadas | No ejecuta nada del contenido del SARIF        |
| `scheduler`          | Vencimientos, recordatorios, revalidación contra CISA KEV/EPSS, reportes periódicos                                         | —                                              |

## 3. Despliegue en AWS

```mermaid
flowchart TB
  subgraph Edge["Borde"]
    R53["Route 53 + ACM<br/>(opcional, dominio propio)"]
    CF["CloudFront<br/>response headers policy: CSP, HSTS"]
    WAF["AWS WAF<br/>(opcional)"]
  end

  subgraph App["Región principal (p. ej. us-east-1)"]
    S3W[("s3: shiftguard-portal<br/>privado, OAC")]
    API["API Gateway HTTP API<br/>throttling"]
    L1["λ api-bff"]
    L2["λ pipeline-api"]
    L3["λ ingest"]
    L4["λ scheduler"]
    EBS["EventBridge Scheduler<br/>diario"]
    S3R[("s3: shiftguard-reports<br/>KMS, versionado, lifecycle 90d")]
    T1[("DynamoDB tablas<br/>on-demand, PITR, KMS")]
    KMS["KMS CMK<br/>rotación anual"]
    SM["Secrets Manager<br/>(solo si es inevitable)"]
    CW["CloudWatch Logs + alarmas"]
    CT["CloudTrail"]
    BUD["AWS Budgets"]
  end

  subgraph SecSvc["Servicios de seguridad"]
    SH["Security Hub<br/>+ estándar FSBP"]
    INS["Inspector v2"]
    ECR[("ECR")]
  end

  OIDC["IAM OIDC provider<br/>vstoken.dev.azure.com"]
  ROLE["Rol shiftguard-pipeline<br/>s3:PutObject en prefijo +<br/>execute-api en /pipeline/*"]

  R53 --> CF
  WAF --- CF
  CF --> S3W
  CF -->|/api/*| API
  API --> L1
  API --> L2
  S3R -->|ObjectCreated| L3
  EBS --> L4
  L1 & L2 & L3 & L4 --> T1
  L3 --> SH
  L3 --> INS
  INS --> ECR
  OIDC --> ROLE
  ROLE --> S3R
  ROLE --> API
  KMS -.-> S3R & T1
  L1 & L2 & L3 & L4 --> CW
```

Notas:

- El portal y la API comparten origen (CloudFront enruta `/api/*` a API Gateway). Así la cookie de sesión es `SameSite=Strict` y **no hace falta CORS**.
- Los buckets nunca son públicos: el portal se sirve con Origin Access Control y los reportes solo los escribe el rol del pipeline.
- Cada Lambda tiene su propio rol IAM con permisos mínimos (ver §8).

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

  P->>T: inputs (tools, failOnSeverity, awsServiceConnection)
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

| Lugar                                                  | Qué muestra                                                                                                                           | Cómo se genera                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| **Log de la tarea**                                    | Secciones plegables por herramienta (`##[group]`), tabla de totales por severidad, resultado del gate en color y la política efectiva | `console` + comandos de logging de ADO              |
| **Resumen de la ejecución** (página principal del run) | Tarjeta con el estado del gate, totales con insignias de color, top 5 de hallazgos críticos/altos y un enlace a la pestaña            | Markdown subido con `##vso[task.uploadsummary]`     |
| **Pestaña "ShiftGuard"**                               | La vista completa (ver abajo)                                                                                                         | React + `azure-devops-ui`, leyendo el adjunto SARIF |
| **Pull request** (Fase 2)                              | Comentario con el resumen y un _status check_ que bloquea el merge                                                                    | REST de ADO con `System.AccessToken`                |

Diseño de la pestaña:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ ✖ Gate FAILED · política: high · 3 hallazgos bloqueantes   [Ver política]│
├──────────┬──────────┬──────────┬──────────┬──────────┬──────────────────┤
│ CRITICAL │   HIGH   │  MEDIUM  │   LOW    │SUPRIMIDOS│  ◔ dona por      │
│    1     │    2     │    7     │   12     │    2     │    severidad     │
│  +1 nuevo│ −1 vs ant│          │          │          │  ▇▅▂ por tool    │
├──────────┴──────────┴──────────┴──────────┴──────────┴──────────────────┤
│ [Herramienta ▾] [Severidad ▾] [Archivo ▾] [Estado ▾]  ☐ Solo nuevos  🔍  │
├─────────────────────────────────────────────────────────────────────────┤
│ ● CRIT  CVE-2024-XXXX  openssl 3.0.1 → 3.0.15   Dockerfile:1    trivy   │
│ ● HIGH  CKV_AWS_20     S3 bucket público        s3.tf:12        checkov │
│ ◌ HIGH  CKV_AWS_18     (suprimido · EXC-0042 · vence 20-ene)    checkov │
│ …                                                                       │
├─────────────────────────────────────────────────────────────────────────┤
│ Panel de detalle: descripción · ubicación con enlace a la línea en el   │
│ repo · versión que corrige · CVSS / EPSS / KEV · ayuda de la regla ·    │
│ [Solicitar excepción]                                                   │
└─────────────────────────────────────────────────────────────────────────┘
```

- **Nuevos vs. existentes:** comparando fingerprints con la última ejecución de la rama base, la pestaña marca qué hallazgos introdujo este cambio. Es la vista que más le importa a un desarrollador.
- **Suprimidos visibles:** aparecen atenuados, con el ID de la excepción y su vencimiento.
- **Gráficos ligeros:** dona y barras en SVG propio (sin librerías pesadas), con los colores de severidad del tema de ADO, y soporte de modo oscuro.
- **Accesibilidad:** la severidad nunca se comunica solo con color (texto + icono), con navegación por teclado.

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

## 6. Flujo: login en el portal (patrón BFF)

```mermaid
sequenceDiagram
  autonumber
  participant U as Navegador
  participant CF as CloudFront
  participant B as λ api-bff
  participant E as Entra ID
  participant D as DynamoDB sessions

  U->>CF: GET /
  CF-->>U: SPA estática (CSP estricta)
  U->>B: GET /api/auth/login
  B->>B: genera state, nonce, code_verifier (PKCE)
  B-->>U: 302 a Entra + cookie temporal cifrada
  U->>E: login (MFA según políticas del tenant)
  E-->>U: 302 /api/auth/callback?code=…
  U->>B: callback
  B->>E: canjea code + code_verifier
  E-->>B: id_token, access_token, refresh_token
  B->>B: valida firma, iss, aud y nonce, extrae roles
  B->>D: guarda sesión (tokens cifrados con KMS, TTL)
  B-->>U: Set-Cookie __Host-sg_session (HttpOnly, Secure, SameSite=Strict)
  Note over U,B: El navegador nunca ve un token
```

Cada petición posterior: cookie → sesión → roles → autorización por recurso. Mutaciones exigen además cabecera anti-CSRF y `Origin` válido.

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

| Identidad               | Dónde                         | Permisos                                                                                                     | Credencial                                                                   |
| ----------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Usuario del portal      | Entra ID                      | Rol de aplicación: `Viewer`, `Developer`, `SecurityApprover`, `RiskOwner`, `Admin`                           | Login interactivo + MFA                                                      |
| Extensión (pestaña/hub) | Azure DevOps                  | `vso.build` (Fase 1), `vso.build_execute` (Fase 2)                                                           | Token del SDK, corta duración                                                |
| Pipeline                | IAM rol `shiftguard-pipeline` | `s3:PutObject` en `reports/<org>/<proyecto>/*`; `execute-api:Invoke` en `GET /pipeline/*`                    | OIDC workload identity federation, `sub` restringido a la service connection |
| `api-bff`               | IAM                           | DynamoDB CRUD en sus tablas; `audit` solo `PutItem`; `kms:Decrypt/Encrypt`                                   | Rol de ejecución                                                             |
| `api-bff` → Entra       | App registration confidencial | OBO hacia Azure DevOps                                                                                       | Federated credential (preferido) o certificado en Secrets Manager            |
| `ingest`                | IAM                           | `s3:GetObject` en reportes; DynamoDB escritura; `securityhub:BatchImportFindings`; `inspector2:ListFindings` | Rol de ejecución                                                             |
| `scheduler`             | IAM                           | DynamoDB lectura/actualización de excepciones; `ses:SendEmail`                                               | Rol de ejecución                                                             |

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

Cada flecha numerada que cruza una zona tiene controles en el [modelo de amenazas](PLAN.md#41-modelo-de-amenazas-stride-resumido).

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

| Método  | Ruta                                                        | Rol mínimo                   | Descripción                                  |
| ------- | ----------------------------------------------------------- | ---------------------------- | -------------------------------------------- |
| GET     | `/auth/login`, `/auth/callback`, `/auth/logout`, `/auth/me` | —                            | Sesión BFF                                   |
| GET     | `/repos`                                                    | Viewer                       | Repos con postura y tendencia                |
| GET     | `/repos/{repoId}/scans`                                     | Viewer                       | Historial de escaneos                        |
| GET     | `/findings?repo&severity&tool&status&q`                     | Viewer                       | Explorador paginado                          |
| GET     | `/findings/{fingerprint}`                                   | Viewer                       | Detalle + ocurrencias + excepción            |
| POST    | `/exceptions`                                               | Developer                    | Crear solicitud                              |
| GET     | `/exceptions?status&repo&expiringIn`                        | Viewer                       | Registro de excepciones                      |
| GET     | `/exceptions/{id}`                                          | Viewer                       | Detalle con historial                        |
| POST    | `/exceptions/{id}/decision`                                 | SecurityApprover / RiskOwner | Aprobar, rechazar o pedir cambios            |
| POST    | `/exceptions/{id}/renew`                                    | Developer (dueño)            | Solicitar renovación (vuelve a aprobación)   |
| POST    | `/exceptions/{id}/revoke`                                   | SecurityApprover             | Revocar                                      |
| GET/PUT | `/policies/{scope}`                                         | Viewer / Admin               | Leer / cambiar política (PUT abre PR)        |
| POST    | `/repos/{repoId}/scan`                                      | Developer                    | Encolar pipeline (OBO)                       |
| GET     | `/audit?target&actor&from&to`                               | SecurityApprover             | Auditoría                                    |
| GET     | `/metrics`                                                  | Viewer                       | KPIs (MTTR, deuda de excepciones, cobertura) |
| GET     | `/pipeline/exceptions?repo=`                                | IAM (rol del pipeline)       | Solo para la tarea                           |

Contrato definido con **OpenAPI 3.1** generado desde los esquemas zod, para que cliente y servidor no se desalineen.

## 12. Portal: pantallas

```mermaid
flowchart LR
  LOGIN["Login"] --> DASH["Dashboard<br/>postura, tendencia,<br/>top reglas, MTTR"]
  DASH --> REPOS["Repos<br/>tabla + criticidad"]
  REPOS --> REPO["Detalle de repo<br/>escaneos, hallazgos,<br/>política efectiva"]
  DASH --> FIND["Explorador de hallazgos"]
  FIND --> FDET["Detalle de hallazgo<br/>→ Solicitar excepción"]
  FDET --> EXNEW["Formulario de excepción"]
  DASH --> EXREG["Registro de excepciones<br/>pendientes · activas · por vencer"]
  EXREG --> EXDET["Detalle de excepción<br/>aprobaciones, PR, auditoría"]
  DASH --> POL["Políticas"]
  DASH --> AUD["Auditoría"]
```

## 13. Estructura completa del repositorio

```
ShiftGuard/
├─ .github/
│  ├─ CODEOWNERS
│  ├─ dependabot.yml
│  └─ workflows/              # codeql.yml, scorecard.yml (fijadas por SHA)
├─ packages/
│  └─ core/                   # dominio puro, sin I/O, compartido por todos
│     ├─ src/
│     │  ├─ model/            # Finding, Severity, Scan, Exception, Policy
│     │  ├─ severity/         # normalización CVSS/level → severidad
│     │  ├─ sarif/            # parse, validate, merge, fingerprint
│     │  ├─ policy/           # gate.ts, effective-policy.ts
│     │  ├─ exceptions/       # matching, vigencia, reglas de duración
│     │  └─ schemas/          # zod: shiftguard.yml, API, ASFF
│     └─ test/                # + fixtures SARIF reales
├─ tasks/
│  └─ shiftguard/
│     ├─ task.json
│     ├─ tools.lock.json      # versión + URL + sha256 por herramienta
│     ├─ src/
│     │  ├─ index.ts
│     │  ├─ inputs.ts
│     │  ├─ config/loader.ts
│     │  ├─ tools/            # installer.ts, scanner.ts, trivy.ts, checkov.ts, gitleaks.ts, semgrep.ts
│     │  ├─ connected/        # aws-credentials.ts, exceptions-client.ts, upload.ts
│     │  └─ report/           # attachment.ts, artifact.ts, summary.ts
│     └─ test/
├─ ui/                        # dentro de Azure DevOps
│  ├─ src/
│  │  ├─ build-tab/
│  │  ├─ project-hub/
│  │  └─ shared/              # cliente de adjuntos, componentes comunes
│  └─ webpack.config.js
├─ services/
│  ├─ api-bff/                # handlers, auth/, authz/, routes/, ado-client/
│  ├─ pipeline-api/
│  ├─ ingest/                 # sarif → findings, asff mapper, inspector
│  └─ scheduler/              # expiry, kev-sync, notifications
├─ portal/
│  ├─ src/
│  │  ├─ pages/               # Dashboard, Repos, Findings, Exceptions, Policies, Audit
│  │  ├─ components/
│  │  ├─ api/                 # cliente tipado desde OpenAPI
│  │  └─ auth/                # solo estado de sesión, sin tokens
│  ├─ e2e/                    # Playwright
│  └─ vite.config.ts
├─ infra/
│  ├─ modules/
│  │  ├─ storage/             # S3 reports + KMS
│  │  ├─ data/                # DynamoDB
│  │  ├─ pipeline-identity/   # OIDC provider + rol
│  │  ├─ api/                 # API Gateway + Lambdas
│  │  ├─ portal/              # S3 + CloudFront + headers + WAF opcional
│  │  ├─ security-services/   # Security Hub, Inspector
│  │  └─ observability/       # logs, alarmas, budget
│  ├─ envs/
│  │  ├─ dev/
│  │  └─ prod/
│  └─ bootstrap/              # bucket de estado remoto
├─ demo/
│  ├─ app/                    # código con dependencias vulnerables
│  ├─ Dockerfile
│  ├─ terraform/
│  ├─ shiftguard.yml
│  └─ azure-pipelines.yml
├─ docs/
│  ├─ PLAN.md
│  ├─ ARCHITECTURE.md
│  ├─ adr/
│  ├─ security/               # threat-model.md, exception-management.md, controls.md
│  ├─ configuration.md        # referencia de shiftguard.yml
│  └─ images/
├─ azure-pipelines.yml        # CI/CD de ShiftGuard
├─ shiftguard.yml
├─ vss-extension.json
├─ overview.md
├─ package.json               # npm workspaces
├─ tsconfig.base.json
├─ eslint.config.js
├─ SECURITY.md · CONTRIBUTING.md · CHANGELOG.md · LICENSE
└─ README.md · README.es.md
```

## 14. CI/CD de ShiftGuard

```mermaid
flowchart LR
  PR["PR a main"] --> V["Validar<br/>lint · typecheck · tests<br/>cobertura core ≥ 90 %"]
  V --> SEC["Seguridad<br/>ShiftGuard sobre sí mismo<br/>npm audit · terraform validate"]
  SEC --> BLD["Build<br/>esbuild tarea/Lambdas<br/>webpack UI · vite portal"]
  BLD --> PKG["Empaquetar<br/>tfx → .vsix<br/>SBOM CycloneDX"]
  PKG --> MAIN{"¿main?"}
  MAIN -->|sí| DEV["Desplegar dev<br/>terraform apply<br/>vsix privado"]
  DEV --> E2E["E2E Playwright<br/>ZAP baseline"]
  E2E --> TAG{"¿tag vX.Y.Z?"}
  TAG -->|sí| APPR["Aprobación manual<br/>(environment prod)"]
  APPR --> PROD["Marketplace + prod<br/>firma cosign + provenance"]
```
