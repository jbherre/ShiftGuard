# ShiftGuard Blueprints — Repos, pipelines y permisos que nacen seguros

[English](PROVISIONING.md) · **Español**

> Aprobado en [ADR 0005](adr/0005-provisioning-gitops-terraform.es.md). Complementa a [POSTURE.es.md](POSTURE.es.md):
> **Blueprints** hace que lo nuevo nazca cumpliendo las políticas; **Posture** detecta lo que deja de cumplirlas.

## 1. Qué resuelve

Hoy, crear un repo en Azure DevOps suele terminar con:

- Sin políticas de rama.
- Un pipeline copiado de otro proyecto.
- Permisos dados a mano.
- Sin escaneo de seguridad.

Con Blueprints, un desarrollador pide **"un servicio API en Node para el equipo Pagos"** y recibe, en minutos y sin tickets, todo configurado según el estándar:

| Se crea            | Configurado así                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Repositorio        | Nombre según convención, README, `.gitignore`, `CODEOWNERS`, `shiftguard.yml`, `SECURITY.md`                              |
| Políticas de rama  | Las del paquete `org-baseline` (revisores, reset de votos, build validation, revisores obligatorios para rutas sensibles) |
| Pipeline           | YAML que **extiende la plantilla obligatoria de ShiftGuard** (escaneo, gate, SBOM)                                        |
| Entornos           | `dev` sin aprobación; `prod` con aprobaciones, _branch control_ y check de plantilla obligatoria                          |
| Service connection | Solo con workload identity federation, limitada al proyecto, con aprobación para producción                               |
| Permisos           | Modelo estándar de grupos (ver §4) vinculado a grupos de Entra ID                                                         |
| Seguimiento        | Área en Azure Boards y metadatos del repo (equipo dueño, criticidad, exposición a internet) para métricas                 |

## 2. Cómo funciona: GitOps con Terraform sobre Azure DevOps

```mermaid
sequenceDiagram
  autonumber
  actor Dev as Desarrollador
  participant P as Portal ShiftGuard
  participant API as api-bff
  participant G as Repo "ado-platform" (estado deseado)
  participant CI as Pipeline de plataforma (Terraform)
  actor Owner as Dueño de plataforma / seguridad
  participant ADO as Azure DevOps

  Dev->>P: elige blueprint "node-api", equipo, criticidad
  P->>API: POST /provisioning/requests
  API->>API: valida contra políticas (nombre, equipo, criticidad, cuota)
  API->>G: abre PR con la definición del repo (token del usuario)
  G->>CI: el PR dispara terraform plan
  CI-->>G: comenta el plan (qué se va a crear)
  Owner->>G: aprueba el PR (obligatorio si la criticidad es alta o pide prod)
  G->>CI: merge → terraform apply (identidad con permisos acotados, sin secretos)
  CI->>ADO: crea repo, políticas, pipeline, entornos, permisos
  CI->>API: notifica el resultado
  API->>API: Posture verifica el nuevo recurso (debe cumplir al 100 %)
  API-->>Dev: listo, con enlaces
```

**Por qué así:**

- **El estado deseado de Azure DevOps vive en Git.** Se puede revisar, versionar y auditar, y revertir es un `git revert`.
- **Terraform** (proveedor oficial `microsoft/azuredevops`) ya sabe crear repos, políticas, pipelines, entornos, checks, grupos y permisos. No reinventamos un orquestador.
- **El plan antes de aplicar** muestra exactamente qué cambiará. Es el mismo patrón _plan → aprobación → aplicar_ que usa la remediación de postura.
- **Detección de desvíos gratis:** un `terraform plan` programado cada noche muestra si alguien cambió algo a mano. Eso alimenta la métrica POS-2.
- **El portal no tiene permisos de escritura sobre ADO.** Solo abre PRs con la identidad del usuario. Quien escribe es el pipeline de plataforma, con una identidad federada y limitada, detrás de aprobación.

## 3. Blueprints como código

```yaml
# blueprints/node-api.yml
version: 1
blueprint: node-api
description: Servicio HTTP en Node.js con despliegue a AWS
inputs:
  name: { pattern: '^[a-z][a-z0-9-]{2,40}$' }
  team: { from: teams }
  criticality: { enum: [tier-1, tier-2, tier-3] }
  internetFacing: { type: boolean }
repository:
  namingConvention: '{team}-{name}'
  template: templates/node-api # archivos iniciales
  defaultBranch: main
policies:
  pack: org-baseline
  overrides:
    tier-1:
      minReviewers: 2
      failOnSeverity: high
    tier-3:
      minReviewers: 1
      failOnSeverity: critical
pipeline:
  extends: shiftguard-templates/secure-node.yml@v1
environments:
  - name: dev
  - name: prod
    approvals: { groups: ['{team}-leads'], minApprovers: 1 }
    checks: [requiredTemplate, branchControl]
permissions:
  model: standard-v1
approvalRequired:
  when: "criticality == 'tier-1' || internetFacing"
```

Los blueprints también son políticas como código. Crear o cambiar un blueprint pasa por PR con revisión del equipo de plataforma y de seguridad.

## 4. Permisos: modelo estándar

| Grupo por repo/proyecto | Vinculado a               | Puede                            | No puede                                    |
| ----------------------- | ------------------------- | -------------------------------- | ------------------------------------------- |
| `{team}-readers`        | Grupo de Entra del área   | Leer código, ver builds          | Contribuir                                  |
| `{team}-contributors`   | Grupo de Entra del equipo | Ramas, PRs, ejecutar pipelines   | Saltar políticas, _force push_, borrar repo |
| `{team}-maintainers`    | Líderes técnicos          | Gestionar ramas, aprobar PRs     | Cambiar permisos o políticas de seguridad   |
| `{team}-leads`          | Líderes                   | Aprobar despliegues a prod       | Editar pipelines protegidos sin PR          |
| `platform-admins`       | Equipo de plataforma      | Administrar (solo vía Terraform) | Acceso interactivo permanente               |

Buenas prácticas incluidas:

- **Permisos por grupo, nunca por persona.** La pertenencia la gestiona Entra ID, que es la fuente única de identidades.
- **Solicitud de acceso desde el portal:** pide entrar a un grupo, lo aprueba el dueño del repo y se registra en la auditoría. Se implementa como PR al estado deseado, o con _access packages_ de Entra si la organización tiene licencia.
- **Acceso de administrador justo a tiempo (JIT):** sin administradores permanentes. Con Entra PIM si hay licencia; si no, con elevación temporal mediante PR que vence sola.
- **Revisiones periódicas de acceso:** cada trimestre los dueños confirman quién sigue en sus grupos. Lo que no se confirma se retira, y alimenta la métrica de identidad.
- **Detección:** las reglas SG-IAM de Posture encuentran permisos dados a mano a personas, exceso de administradores, herencias rotas y cuentas inactivas.

## 5. Escenarios que detecta (en combinación con Posture)

| Escenario                                           | Cómo se detecta                                              | Qué pasa                                                                               |
| --------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Repo creado a mano, fuera de Blueprints             | Inventario de Posture: repo sin definición en `ado-platform` | Hallazgo "recurso no gestionado" + opción de **adoptarlo** (import a Terraform vía PR) |
| Alguien quitó una política de rama                  | Posture (SG-REPO-001) + `terraform plan` nocturno con desvío | Hallazgo + PR automático que restaura el estado deseado                                |
| Pipeline de producción que no extiende la plantilla | SG-PIPE-003 + check _Required template_                      | El check bloquea el despliegue y aparece el hallazgo                                   |
| Permiso dado directamente a una persona             | SG-IAM                                                       | Hallazgo; la corrección es moverlo a un grupo                                          |
| Service connection con secreto                      | SG-SC-002                                                    | Hallazgo + guía de migración a workload identity federation                            |
| Repo tier-1 con `failOnSeverity: none`              | Política del blueprint frente a `shiftguard.yml`             | Hallazgo; relajar requiere excepción aprobada                                          |

## 6. Seguridad de esta función

| Riesgo                                        | Control                                                                                                                                               |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Robo de la identidad que crea recursos en ADO | Vive solo en el pipeline de plataforma, federada (sin secretos), limitada a los permisos que Terraform necesita y detrás de un entorno con aprobación |
| Alguien usa Blueprints para darse permisos    | Todo cambio de permisos es un PR al estado deseado, con CODEOWNERS del equipo de seguridad; nadie aprueba su propia solicitud                         |
| Un blueprint malicioso o con errores          | Los blueprints se versionan y revisan; el plan de Terraform se muestra antes de aplicar; Posture valida cada recurso recién creado                    |
| El estado de Terraform expone datos           | Backend remoto cifrado (S3 + KMS) con acceso solo para el pipeline de plataforma; sin secretos en el estado (WIF)                                     |
