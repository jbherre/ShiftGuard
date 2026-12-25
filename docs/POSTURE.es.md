# ShiftGuard Posture — Seguridad de la plataforma Azure DevOps

[English](POSTURE.md) · **Español**

> Ampliación de alcance aprobada en [ADR 0004](adr/0004-ado-posture-management.es.md).
> Objetivo: que ShiftGuard no solo escanee el **código** que pasa por los pipelines, sino que verifique
> y gobierne la **configuración de Azure DevOps** en sí: organización, proyectos, repos, pipelines,
> conexiones, permisos y extensiones. Es la mitad de DevSecOps que casi nadie revisa.

## 1. Por qué

Un repositorio sin vulnerabilidades no sirve de mucho si:

- Cualquiera puede hacer _push_ directo a `main` sin revisión.
- Un pipeline puede usar la conexión de producción sin aprobación.
- Una service connection guarda un secreto que no se rota desde hace dos años.
- Hay 15 administradores de colección y la mitad son cuentas inactivas.
- El pipeline de seguridad se puede borrar del YAML y nadie se entera.

Esto es **seguridad de la cadena de suministro de software** (CIS Software Supply Chain Security Guide, OWASP Top 10 CI/CD Security Risks, SLSA) aplicada a Azure DevOps.

## 2. Cómo funciona

```mermaid
flowchart LR
  subgraph Policy["Políticas como código"]
    PACK["Policy packs YAML<br/>reglas, parámetros, alcance, modo"]
  end
  subgraph AWS["Backend ShiftGuard"]
    COL["λ posture-collector<br/>inventario de ADO (solo lectura)"]
    EVAL["Motor de evaluación<br/>packages/core/posture"]
    REM["λ posture-remediator<br/>(opcional, con aprobación)"]
    DB[("DynamoDB<br/>inventario, hallazgos,<br/>excepciones, auditoría")]
  end
  ADO["Azure DevOps REST<br/>org · proyectos · repos · pipelines<br/>conexiones · permisos · extensiones"]
  AUD["Auditoría de ADO<br/>(streaming de eventos)"]
  PORTAL["Portal<br/>cumplimiento, excepciones,<br/>editor de políticas"]

  PACK --> EVAL
  COL -->|identidad de auditor, sin secretos| ADO
  COL --> EVAL --> DB
  AUD -->|cambio detectado| COL
  PORTAL --> DB
  PORTAL -->|"PR al repo de políticas"| PACK
  DB --> REM
  REM -->|"plan → aprobación → aplicar"| ADO
```

1. **Recolector (solo lectura):** cada noche, y cuando la auditoría de ADO avisa de un cambio, toma un inventario normalizado de la organización.
2. **Motor de evaluación:** funciones puras en `packages/core/posture` que aplican las reglas al inventario. Es el mismo patrón del escaneo de código, así que reutiliza hallazgos, severidad, excepciones y gate.
3. **Hallazgos de postura:** entran al mismo flujo que los de código. Aparecen en el portal, pasan por el proceso de excepciones con aprobación y van a Security Hub.
4. **Remediación (opcional y explícita):** para reglas que lo permiten, la plataforma genera un **plan** del cambio (como `terraform plan`), un aprobador lo autoriza y otra identidad separada lo aplica. Todo queda en la auditoría.

## 3. Definir y gestionar las reglas

Las reglas viven como código en un repositorio de políticas (GitOps). El portal es un **editor** que abre PRs sobre ese repositorio; nunca cambia reglas "en caliente".

```yaml
# policies/org-baseline.yml
version: 1
pack: org-baseline
rules:
  - id: SG-REPO-001 # política de rama en la rama por defecto
    enabled: true
    severity: high
    mode: enforce # audit | enforce
    scope:
      projects: ['*']
      repositories:
        exclude: ['sandbox-*']
    params:
      minReviewers: 2
      resetOnPush: true
      creatorVoteCounts: false
      requireBuildValidation: true

  - id: SG-SC-002 # service connections sin secretos
    severity: critical
    mode: audit
    params:
      allowedAuthSchemes: [WorkloadIdentityFederation, ManagedServiceIdentity]
```

- **Modos:** `audit` (solo reporta), `enforce` (reporta, y si la regla lo permite propone la corrección y bloquea los pipelines que dependan de ella).
- **Herencia:** organización → proyecto → repo. Un nivel inferior puede **endurecer**, pero no **relajar**: la relajación es una excepción y pasa por aprobación.
- **Paquetes incluidos:** `org-baseline` (mínimo recomendado), `cis-supply-chain` (mapeo a CIS) y `owasp-cicd-top10`.

## 4. Catálogo inicial de reglas

| Familia                  | ID          | Regla                                                                                       | Riesgo que cubre               | ¿Remediable?          |
| ------------------------ | ----------- | ------------------------------------------------------------------------------------------- | ------------------------------ | --------------------- |
| **Organización**         | SG-ORG-001  | Acceso de apps OAuth de terceros desactivado                                                | Robo de tokens vía apps        | Sí                    |
|                          | SG-ORG-002  | Proyectos públicos no permitidos                                                            | Exposición de código           | Sí                    |
|                          | SG-ORG-003  | Auditoría activada y con streaming a un SIEM                                                | Falta de trazabilidad          | No (manual)           |
|                          | SG-ORG-004  | Restricciones de PAT: sin PAT globales ni de alcance completo, vida máxima ≤ 30 días        | Credenciales de larga duración | No (Entra)            |
|                          | SG-ORG-005  | Organización conectada a Entra ID con acceso condicional/MFA                                | Cuentas sin MFA                | No (manual)           |
|                          | SG-ORG-006  | Acceso de invitados externos controlado                                                     | Accesos no gobernados          | Sí                    |
| **Identidad y permisos** | SG-IAM-001  | Máximo N administradores de colección / proyecto                                            | Exceso de privilegios          | No                    |
|                          | SG-IAM-002  | Usuarios inactivos > 90 días sin acceso                                                     | Cuentas huérfanas              | No                    |
|                          | SG-IAM-003  | Nadie fuera de un grupo puede administrar permisos                                          | Escalada de privilegios        | No                    |
| **Repositorios**         | SG-REPO-001 | Política de rama en la rama por defecto (revisores, reset de votos, el autor no se aprueba) | Cambios sin revisión           | Sí                    |
|                          | SG-REPO-002 | Validación de build obligatoria con ShiftGuard en PRs                                       | Código sin escanear            | Sí                    |
|                          | SG-REPO-003 | Revisores obligatorios para `shiftguard.yml`, pipelines e IaC                               | Auto-aprobación de excepciones | Sí                    |
|                          | SG-REPO-004 | Sin permiso de _force push_ ni de saltar políticas para contribuidores                      | Reescritura de historial       | Sí                    |
|                          | SG-REPO-005 | Secret scanning / push protection activo (GHAzDO)                                           | Secretos en el código          | Sí                    |
| **Pipelines**            | SG-PIPE-001 | Solo pipelines YAML; creación de pipelines clásicos desactivada                             | Cambios no versionados         | Sí                    |
|                          | SG-PIPE-002 | Alcance del token del job limitado al proyecto actual                                       | Movimiento lateral             | Sí                    |
|                          | SG-PIPE-003 | Pipelines de producción extienden la **plantilla obligatoria** de ShiftGuard                | Saltarse el escaneo            | Sí (check)            |
|                          | SG-PIPE-004 | Variables "settable at queue time" restringidas                                             | Inyección de parámetros        | Sí                    |
|                          | SG-PIPE-005 | Recursos protegidos no abiertos a "todos los pipelines"                                     | Uso indebido de recursos       | Sí                    |
| **Service connections**  | SG-SC-001   | Requieren aprobación o _branch control_ si apuntan a producción                             | Despliegues no autorizados     | Sí                    |
|                          | SG-SC-002   | Usan workload identity federation (sin secretos)                                            | Secretos de larga duración     | No (migración guiada) |
|                          | SG-SC-003   | No compartidas con todos los proyectos                                                      | Movimiento lateral             | Sí                    |
| **Entornos**             | SG-ENV-001  | Entornos `prod*` con aprobaciones y checks                                                  | Despliegues sin control        | Sí                    |
| **Biblioteca**           | SG-LIB-001  | Grupos de variables con secretos vinculados a Key Vault                                     | Secretos dispersos             | No                    |
| **Agentes**              | SG-AGT-001  | Pools self-hosted no compartidos entre proyectos críticos y no críticos                     | Contaminación entre builds     | No                    |
| **Extensiones**          | SG-EXT-001  | Extensiones instaladas con alcances de alto riesgo revisadas                                | Extensiones maliciosas         | No                    |
| **Artifacts**            | SG-ART-001  | Feeds con upstreams controlados (sin _dependency confusion_)                                | Paquetes suplantados           | No                    |

Cada regla trae: descripción, por qué importa, cómo corregirlo a mano, mapeo a marcos (CIS SSC, OWASP CI/CD, NIST SSDF, ISO 27001 A.8) y si es auto-remediable.

## 5. Seguridad de esta función (es la parte más sensible de ShiftGuard)

| Riesgo                                                        | Control                                                                                                                                                                                      |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| La identidad del recolector se roba y se usa para cambiar ADO | Identidad **solo lectura** (grupo "ShiftGuard Auditors" con permisos de lectura); sin secretos: federación AWS → Entra                                                                       |
| La remediación se convierte en una puerta trasera             | Identidad de escritura **separada**, desactivada por defecto; cada cambio requiere plan + aprobación de un rol distinto + auditoría; alcance limitado a las reglas marcadas como remediables |
| Cambiar reglas para relajar controles sin que nadie lo note   | Reglas en repo con PR y CODEOWNERS; relajar = excepción con aprobación                                                                                                                       |
| El inventario expone información sensible de la organización  | Cifrado KMS, solo el portal con RBAC lo lee; no se guardan valores de secretos, solo metadatos                                                                                               |
| APIs de ADO no documentadas cambian                           | Recolectores aislados por familia, con pruebas de contrato y degradación controlada (una regla queda "no evaluable", no falla todo)                                                          |

## 6. Qué más puede hacer la plataforma

Ordenado por valor y esfuerzo. Lo marcado con ⭐ tiene alto impacto para el portafolio.

| Capacidad                                            | Qué aporta                                                                                                                                                                                                                    | Dónde vive                             | Fase sugerida |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------- |
| ⭐ **Escaneo de seguridad de los YAML de pipelines** | Reglas propias para `azure-pipelines.yml`: tareas sin versión fija, `curl \| bash`, scripts que imprimen secretos, `persistCredentials`, plantillas de repos no confiables. Equivale a lo que hace zizmor para GitHub Actions | Tarea (sin backend)                    | 2             |
| ⭐ **Plantilla de pipeline obligatoria**             | ShiftGuard publica una plantilla `extends:` y el check _Required template_ garantiza que los pipelines de producción la usen. El escaneo deja de ser opcional                                                                 | Repo de plantillas + regla SG-PIPE-003 | 2             |
| **PR: comentario y status check**                    | El desarrollador ve los hallazgos nuevos en su PR                                                                                                                                                                             | Tarea                                  | 2             |
| **SBOM y licencias**                                 | SBOM CycloneDX de cada build; política de licencias prohibidas (GPL en productos cerrados, etc.)                                                                                                                              | Tarea (Trivy)                          | 2             |
| ⭐ **Work items automáticos**                        | Hallazgos críticos/altos crean work items en Azure Boards con SLA, y se cierran solos al corregirse                                                                                                                           | Backend                                | 4             |
| **Priorización por riesgo real**                     | EPSS, CISA KEV, criticidad del repo y exposición a internet ordenan qué corregir primero                                                                                                                                      | Core + scheduler                       | 3–4           |
| **Imágenes: escaneo, firma y verificación**          | Trivy sobre la imagen construida, firma con cosign y verificación antes de desplegar                                                                                                                                          | Tarea + plantilla                      | 3             |
| **Provenance SLSA**                                  | Atestaciones de cómo se construyó cada artefacto                                                                                                                                                                              | Plantilla                              | 5             |
| **DAST (ZAP) como etapa**                            | Escaneo dinámico del entorno de pruebas                                                                                                                                                                                       | Plantilla                              | 5             |
| ⭐ **Cumplimiento y evidencias**                     | Paneles por marco (ISO 27001, SOC 2, PCI DSS, CIS) y exportación de evidencias para auditorías                                                                                                                                | Portal                                 | 5             |
| **Métricas**                                         | MTTR por severidad, deuda de excepciones, cobertura de escaneo, ranking de equipos                                                                                                                                            | Portal                                 | 4             |
| **Notificaciones**                                   | Teams y correo para hallazgos nuevos, vencimientos y cambios de postura                                                                                                                                                       | Backend                                | 4             |
| **Sugerencias de corrección asistidas por IA**       | Explicación del hallazgo y PR de corrección propuesto (siempre revisado por humanos)                                                                                                                                          | Backend                                | 6 (opcional)  |

## 7. Encaje en las fases

| Fase  | Contenido                                                                                                                                                     |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | MVP de la extensión (en curso)                                                                                                                                |
| 2     | Gitleaks, Semgrep, hub; **escaneo de YAML de pipelines, plantilla obligatoria, PR, SBOM/licencias**                                                           |
| 3     | Backend AWS, Security Hub, Inspector, OIDC                                                                                                                    |
| 4     | Portal: hallazgos, excepciones, métricas, notificaciones, work items                                                                                          |
| **5** | **ShiftGuard Posture:** recolector, motor de reglas, paquetes `org-baseline` / CIS / OWASP CI-CD, editor de políticas en el portal, cumplimiento y evidencias |
| **6** | Remediación con plan y aprobación, provenance SLSA, DAST, asistencia con IA                                                                                   |

El escaneo de YAML y la plantilla obligatoria se adelantan a la Fase 2 porque no necesitan backend y aportan mucho desde el principio.
