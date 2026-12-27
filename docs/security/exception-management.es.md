# Gestión de excepciones de ciberseguridad en ShiftGuard

[English](exception-management.md) · **Español**

> Una excepción **no es un "ignorar"**: es una **aceptación formal de riesgo**, limitada en alcance y en tiempo, aprobada por quien tiene autoridad para aceptar ese riesgo y auditada de punta a punta.

> **Construido (entrega 4b):** solicitud por hallazgo, aprobación en uno o dos niveles, cambios, rechazo, retiro, revocación, renovaciones y auditoría. La tarea comprueba las aprobaciones desde la versión 1.6 ([ADR 0013](../adr/0013-governance-modes.es.md)). **Construido (4c):** avisos por correo de cada decisión, de vencimiento y de KEV/EPSS. **Pendiente:** suspensión automática, los límites KEV del §4 y dos métricas del §9. Donde este documento y el [ADR 0012](../adr/0012-request-engine.es.md) difieran, manda el ADR.

## 1. Marcos de referencia

| Marco                                                              | Qué exige y cómo lo cubre ShiftGuard                                                      |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| ISO/IEC 27001:2022, cláusulas 6.1.3 y 8.3 (tratamiento del riesgo) | El riesgo aceptado debe tener dueño y aprobación: aprobadores por nivel y rol `RiskOwner` |
| NIST SP 800-53 rev. 5: CA-5 (POA&M), RA-3, RA-5, PM-4              | Plan de remediación con fecha y seguimiento; revalidación periódica                       |
| NIST CSF 2.0: GV.RM, ID.RA-06                                      | Respuestas al riesgo decididas, documentadas y comunicadas                                |
| NIST SSDF (SP 800-218): RV.2                                       | Analizar y priorizar cada vulnerabilidad antes de decidir aceptarla                       |
| OWASP SAMM: Implementation → Defect Management                     | Registro, métricas y SLA de corrección                                                    |
| PCI DSS 4.0, req. 6.3.1 / 12.10                                    | Clasificación por riesgo y controles compensatorios documentados                          |
| CISA BOD 22-01 (KEV)                                               | Las vulnerabilidades explotadas activamente no se aceptan sin escalamiento                |

## 2. Principios (buenas prácticas)

1. **Alcance mínimo.** Una excepción cubre _un_ hallazgo concreto (fingerprint) o, como máximo, regla + ruta o paquete + versión. **Prohibidos los comodines** (`*`, regla completa en todo el repo). Así, una nueva aparición del mismo problema vuelve a bloquear.
2. **Siempre con vencimiento.** No existen excepciones permanentes. La duración máxima depende de la severidad (§4) y al vencer el hallazgo vuelve a bloquear el build automáticamente.
3. **Separación de funciones.** Quien solicita no aprueba. `Admin` administra la plataforma pero no acepta riesgos. Para `high` y `critical` se exigen dos aprobadores de roles distintos.
4. **La autoridad sube con el riesgo.** A mayor severidad, mayor nivel jerárquico del aprobador (matriz §4).
5. **Justificación tipificada.** Cada solicitud declara un tipo (§3) con campos obligatorios distintos. Texto libre sí, pero no solo texto libre.
6. **Controles compensatorios explícitos.** Para aceptar un riesgo real hay que decir qué lo mitiga mientras tanto (WAF, segmentación, feature flag apagado, etc.).
7. **Plan de remediación con dueño y fecha.** Toda excepción que no sea falso positivo enlaza a un ticket (Azure Boards) con responsable.
8. **Revalidación automática.** Si el contexto cambia (sube el CVSS, el CVE entra en CISA KEV, el EPSS supera un umbral, el repo pasa a estar expuesto a internet), la excepción se suspende y vuelve a aprobación.
9. **Cierre automático por remediación.** Si el hallazgo desaparece del escaneo, la excepción pasa a `closed-remediated`.
10. **Renovaciones limitadas.** Máximo 2 renovaciones; la tercera escala al siguiente nivel de aprobación.
11. **Transparencia.** El hallazgo suprimido **no desaparece**: queda en el SARIF con `suppressions[]` y se ve en la pestaña, el portal y Security Hub (`Workflow.Status = SUPPRESSED`).
12. **Auditoría inmutable.** Cada cambio de estado queda en una tabla de solo inserción, con actor, fecha, antes/después e ID de petición.
13. **Integridad en el pipeline.** La tarea aplica solo las excepciones del registro central y **verifica** quién aprobó cada una. Una excepción escrita a mano en el `shiftguard.yml` de un repositorio no suprime nada.
14. **Revisión periódica.** Cada trimestre, los `RiskOwner` reciben la lista de excepciones activas para reconfirmarlas (_attestation_).
15. **Medir la deuda.** El número de excepciones y su antigüedad son KPIs visibles, no un secreto.

## 3. Tipos de excepción

| Tipo                  | Cuándo                                                                 | Campos obligatorios extra                                                 | Duración máxima                                                     |
| --------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `false-positive`      | El escáner se equivoca: el código no es vulnerable                     | Evidencia técnica (por qué no aplica); validación del equipo de seguridad | 365 días (se revalida si cambia la versión de la regla o el código) |
| `remediation-pending` | Es real, se va a corregir, pero no cabe en este sprint o no hay parche | Ticket, responsable, fecha objetivo                                       | Según severidad (§4)                                                |
| `risk-acceptance`     | Es real y el negocio decide asumirlo                                   | Impacto de negocio, controles compensatorios, `RiskOwner`                 | Según severidad (§4), siempre con 2.º aprobador                     |

Casos **no excepcionables**:

- **Secretos expuestos** (Gitleaks): solo `false-positive`. Si el secreto es real, la única salida es rotarlo y removerlo; no se acepta.
- **CVE en CISA KEV con severidad `critical`**: requiere `RiskOwner` y duración máxima de 7 días.

## 4. Matriz de aprobación y duración

| Severidad      | Aprobador nivel 1                        | Aprobador nivel 2         | Duración máx. `remediation-pending` | Duración máx. `risk-acceptance` |
| -------------- | ---------------------------------------- | ------------------------- | ----------------------------------- | ------------------------------- |
| low            | `SecurityApprover` (o security champion) | —                         | 180 días                            | 365 días                        |
| medium         | `SecurityApprover`                       | —                         | 90 días                             | 180 días                        |
| high           | `SecurityApprover`                       | `RiskOwner`               | 30 días                             | 90 días                         |
| critical       | `SecurityApprover`                       | `RiskOwner` (obligatorio) | 14 días                             | 30 días                         |
| critical + KEV | `SecurityApprover`                       | `RiskOwner`               | 7 días                              | No permitido                    |

Todos los valores se configuran por política (`maxExceptionDays`) y la plataforma **nunca permite superar** el máximo de la política organizacional desde un repo.

## 5. Ciclo de vida

```mermaid
stateDiagram-v2
  [*] --> Draft: Developer crea
  Draft --> Submitted: enviar
  Submitted --> UnderReview: aprobador la toma
  UnderReview --> ChangesRequested: pide cambios
  ChangesRequested --> Submitted: solicitante corrige
  UnderReview --> Rejected: rechaza
  UnderReview --> AwaitingSecondApproval: aprueba nivel 1 (high/critical)
  AwaitingSecondApproval --> Rejected: RiskOwner rechaza
  UnderReview --> Approved: aprueba (low/medium)
  AwaitingSecondApproval --> Approved: RiskOwner aprueba
  Approved --> Active: el siguiente escaneo la aplica
  Active --> ExpiringSoon: faltan ≤ 14 días
  ExpiringSoon --> Submitted: solicitar renovación
  ExpiringSoon --> Expired: vence
  Active --> Suspended: cambio de contexto (KEV, CVSS, EPSS, exposición)
  Suspended --> UnderReview: revalidación
  Active --> Revoked: aprobador revoca
  Active --> ClosedRemediated: el hallazgo desaparece
  ExpiringSoon --> ClosedRemediated: el hallazgo desaparece
  Expired --> [*]
  Revoked --> [*]
  Rejected --> [*]
  ClosedRemediated --> [*]
```

Estados que **suprimen** en el pipeline: solo `Active` y `ExpiringSoon`. Todos los demás dejan el hallazgo bloqueando según la política.

## 6. Flujo completo de punta a punta

```mermaid
sequenceDiagram
  autonumber
  actor Dev as Developer
  participant Tab as Pestaña ADO
  participant Por as Portal
  participant API as api-bff
  participant Reg as Registro (DynamoDB)
  actor Sec as SecurityApprover
  actor Risk as RiskOwner
  participant ADO as Azure DevOps (Repo/PR)
  participant Task as ShiftGuard@1
  participant Sch as scheduler

  Dev->>Tab: ve hallazgo high que bloquea el build
  Tab->>Por: "Solicitar excepción" (deep link con fingerprint)
  Dev->>Por: completa tipo, justificación, controles, ticket, fecha
  Por->>API: POST /exceptions
  API->>API: valida esquema, alcance sin comodines, duración ≤ máximo
  API->>Reg: crea EXC-2026-0042 (Submitted) + evento de auditoría
  API-->>Sec: notificación (correo / Teams)
  Sec->>Por: revisa evidencia y riesgo
  Por->>API: POST /exceptions/EXC-2026-0042/decision (approve, nivel 1)
  API->>API: verifica rol y que Sec ≠ solicitante
  API->>Reg: AwaitingSecondApproval
  API-->>Risk: notificación
  Risk->>Por: aprueba nivel 2
  API->>Reg: Approved
  Reg->>Reg: la publica para los pipelines
  Dev->>ADO: re-ejecuta el pipeline
  Task->>Reg: lee las excepciones aprobadas de este repositorio
  Reg-->>Task: EXC-2026-0042, fingerprint X, y quién la aprobó
  Task->>Task: suprime hallazgo X (suppressions[] con justificación)
  Task-->>Dev: build verde, hallazgo visible como "suprimido"
  loop diario
    Sch->>Reg: vencimientos, KEV, EPSS, hallazgos remediados
    Sch-->>Dev: aviso 14/7/1 días antes de vencer
  end
```

## 7. Dónde se guardan

Nunca en el repositorio al que se refieren: quien escribe el código podría aprobar las suyas. Hay dos registros centrales ([GOVERNANCE-MODES.es.md](../GOVERNANCE-MODES.es.md)):

| Registro                        | Qué prueba la aprobación                                         | Cómo llega al pipeline                                           |
| ------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| Repositorio `shiftguard-config` | Los votos del pull request, que solo Azure DevOps puede escribir | La tarea lee el repositorio en cada escaneo                      |
| AWS                             | La tabla de auditoría, que solo escribe la API                   | Una Lambda publica las aprobadas y un paso anterior las descarga |

- En cada escaneo, la tarea comprueba cuántas aprobaciones exige la severidad **del escaneo**, no la que declara la solicitud.
- Las `exceptions` de `shiftguard.yml` se ignoran, y el log lo dice.
- Sin registro, no se aplica ninguna excepción.

## 8. Notificaciones

| Evento                                     | Destinatario                          | Canal                             |
| ------------------------------------------ | ------------------------------------- | --------------------------------- |
| Solicitud creada                           | Aprobadores del nivel correspondiente | Correo (SES) y/o webhook de Teams |
| Cambios solicitados / rechazo / aprobación | Solicitante                           | Igual                             |
| Vence en 14, 7 y 1 días                    | Solicitante + dueño del ticket        | Igual                             |
| Vencida / suspendida / revocada            | Solicitante + aprobadores             | Igual                             |
| Revisión trimestral                        | `RiskOwner`                           | Correo con resumen                |

Esta tabla ya funciona por correo ([cómo activarla](../AWS.es.md#avisos-de-excepciones)), menos la suspensión y la revisión trimestral. También llega un correo cuando la vulnerabilidad entra en CISA KEV o su EPSS alcanza el 10 %, pero la excepción **no se suspende sola**: decide una persona. El dueño del ticket no los recibe: es un nombre, no una dirección. Teams está pendiente.

Los mensajes no incluyen detalles sensibles del hallazgo: solo el ID y un enlace al portal (que exige login).

## 9. Métricas (KPIs en el portal)

En **Excepciones → Riesgo aceptado** ([definiciones](../METRICS.es.md)). Faltan el cierre por remediación y las vencidas que bloquearon builds.

- Excepciones activas por severidad, tipo, equipo y repo.
- Antigüedad media y percentil 90.
- % de excepciones renovadas vs. cerradas por remediación.
- Excepciones vencidas que bloquearon builds (indica que el proceso funciona).
- Tiempo medio de aprobación (SLA del equipo de seguridad: p. ej. 2 días hábiles).
- "Deuda de riesgo aceptado": suma ponderada por severidad de las excepciones activas.

## 10. Controles técnicos que hacen cumplir el proceso

| Control                                                 | Dónde se implementa                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------------- |
| Validación de alcance (sin comodines) y duración máxima | `packages/core/exceptions` (compartido por API y tarea)                   |
| Separación de funciones y matriz de aprobación          | `api-bff/authz` + pruebas automatizadas por rol                           |
| Verificación de integridad en el pipeline               | `tasks/shiftguard/src/connected/exceptions-client.ts`                     |
| Inmutabilidad de la auditoría                           | IAM: `api-bff` solo `PutItem` en `audit`; PITR activado                   |
| Revalidación KEV/EPSS y vencimientos                    | `services/scheduler` (EventBridge diario)                                 |
| Excepciones fuera del alcance del repositorio           | Registro central, y la comprobación de la tarea en cada escaneo           |
| Trazabilidad externa                                    | Security Hub `Workflow.Status = SUPPRESSED` + nota con el ID de excepción |
