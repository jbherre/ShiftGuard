# ShiftGuard — Métricas y mediciones

[English](METRICS.md) · **Español**

> Un programa DevSecOps que no se mide no se puede mejorar ni defender ante la dirección.
> Cada métrica tiene **definición exacta, fórmula, fuente, nivel de agregación y meta sugerida**,
> para que dos personas que miren el mismo panel lleguen al mismo número.
> Referencias: OWASP SAMM (Implementation → Defect Management), NIST SSDF (RV.1–RV.3), métricas DORA.

## 1. Principios

1. **Definiciones versionadas en código:** las fórmulas viven en `packages/core/metrics` (funciones puras con pruebas). El portal, los reportes y las exportaciones usan la misma implementación.
2. **Historia, no fotos:** cada hallazgo guarda `firstSeen`, `lastSeen`, `fixedAt` y `reopenedAt`. Así se puede calcular tiempo de corrección y tendencias sin depender de cuándo alguien miró el panel.
3. **Instantáneas diarias:** el `scheduler` calcula una vez al día las métricas por repo, proyecto, equipo y organización, y las guarda en la tabla `metrics_daily`. Los paneles leen instantáneas, no recalculan millones de filas.
4. **Accionables:** cada métrica tiene un dueño y una acción asociada cuando se sale de la meta. Las métricas de vanidad ("hallazgos totales encontrados") no van al panel principal.
5. **Sin culpas:** las métricas por equipo sirven para priorizar ayuda, no para castigar.

## 2. Catálogo

### 2.1 Exposición (¿cuánto riesgo tenemos hoy?)

| ID    | Métrica                                          | Fórmula                                                             | Meta sugerida                 |
| ----- | ------------------------------------------------ | ------------------------------------------------------------------- | ----------------------------- |
| EXP-1 | Hallazgos abiertos por severidad                 | Hallazgos con estado `open` (no suprimidos) agrupados por severidad | Crítico = 0                   |
| EXP-2 | Puntaje de riesgo ponderado                      | Σ abiertos × peso (crítico 10, alto 5, medio 2, bajo 0,5)           | Tendencia a la baja mes a mes |
| EXP-3 | Vulnerabilidades explotadas activamente abiertas | Abiertos cuyo CVE está en CISA KEV                                  | 0                             |
| EXP-4 | Antigüedad de lo abierto                         | p50 / p90 de `hoy − firstSeen` por severidad                        | p90 de críticos < 7 días      |
| EXP-5 | Repos con críticos abiertos                      | % de repos con ≥ 1 crítico abierto                                  | < 5 %                         |

### 2.2 Corrección (¿qué tan rápido respondemos?)

| ID    | Métrica             | Fórmula                                                              | Meta sugerida                                             |
| ----- | ------------------- | -------------------------------------------------------------------- | --------------------------------------------------------- |
| REM-1 | MTTR por severidad  | Media y p90 de `fixedAt − firstSeen` de los corregidos en el periodo | Crítico ≤ 7 d · Alto ≤ 30 d · Medio ≤ 90 d · Bajo ≤ 180 d |
| REM-2 | Cumplimiento de SLA | Corregidos dentro del SLA ÷ corregidos en el periodo                 | ≥ 90 %                                                    |
| REM-3 | Fuera de SLA        | Abiertos cuya edad supera el SLA de su severidad                     | 0 críticos                                                |
| REM-4 | Burn-down           | Nuevos vs. corregidos por semana                                     | Corregidos ≥ nuevos                                       |
| REM-5 | Tasa de reapertura  | Reabiertos ÷ corregidos (el hallazgo vuelve tras desaparecer)        | < 5 %                                                     |

### 2.3 Prevención o _shift-left_ (¿lo detenemos antes de que llegue?)

| ID    | Métrica                       | Fórmula                                                                                    | Meta sugerida                            |
| ----- | ----------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------- |
| PRE-1 | Detección temprana            | Hallazgos detectados por primera vez en un PR ÷ total de hallazgos nuevos                  | ≥ 70 %                                   |
| PRE-2 | Hallazgos introducidos por PR | Nuevos (por fingerprint) atribuidos a PRs, por cada 100 PRs                                | Tendencia a la baja                      |
| PRE-3 | Tasa de bloqueo del gate      | Ejecuciones con gate `failed` ÷ ejecuciones                                                | Estable; si sube mucho, revisar política |
| PRE-4 | Tiempo para desbloquear       | Desde el primer `failed` de una rama hasta el siguiente `passed`                           | p50 < 1 día                              |
| PRE-5 | Escape a producción           | Hallazgos que encuentra Inspector en ECR y que el pipeline no vio ÷ hallazgos de Inspector | < 10 %                                   |

### 2.4 Cobertura (¿estamos mirando todo?)

| ID    | Métrica                    | Fórmula                                                                                       | Meta sugerida       |
| ----- | -------------------------- | --------------------------------------------------------------------------------------------- | ------------------- |
| COV-1 | Repos escaneados           | Repos con al menos un escaneo en 30 días ÷ repos activos                                      | ≥ 95 %              |
| COV-2 | Frescura del escaneo       | Días desde el último escaneo de la rama por defecto (p90)                                     | ≤ 7 días            |
| COV-3 | Plantilla obligatoria      | Pipelines de producción que extienden la plantilla de ShiftGuard ÷ pipelines de producción    | 100 %               |
| COV-4 | Cobertura por herramienta  | % de repos con cada escáner aplicable activo (p. ej., repos con Terraform que corren Checkov) | ≥ 95 %              |
| COV-5 | Repos en modo solo reporte | Repos con `failOnSeverity: none` ÷ repos                                                      | Tendencia a la baja |

### 2.5 Riesgo aceptado (excepciones)

| ID    | Métrica                    | Fórmula                                                                    | Meta sugerida                               |
| ----- | -------------------------- | -------------------------------------------------------------------------- | ------------------------------------------- |
| EXC-1 | Excepciones activas        | Por severidad, tipo, equipo                                                | Visible; sin meta fija                      |
| EXC-2 | Deuda de riesgo aceptado   | Σ excepciones activas × peso de severidad                                  | Tendencia a la baja                         |
| EXC-3 | Antigüedad y renovaciones  | p90 de edad; % renovadas                                                   | < 20 % renovadas                            |
| EXC-4 | Resolución por remediación | Excepciones cerradas porque el hallazgo desapareció ÷ excepciones cerradas | ≥ 60 %                                      |
| EXC-5 | Tiempo de aprobación       | Desde `Submitted` hasta decisión                                           | p50 ≤ 2 días hábiles                        |
| EXC-6 | Falsos positivos por regla | Excepciones `false-positive` agrupadas por regla                           | Las 5 reglas con más FP se revisan cada mes |

El portal muestra EXC-1, 2, 3, 5 y 6 en **Excepciones → Riesgo aceptado** (`packages/core/src/requests/metrics.ts`). Se calculan al momento a partir de las solicitudes, que conservan su historia, así que la tendencia de 90 días no necesita copias diarias. Un hallazgo renovado cuenta una vez y su antigüedad es la de la primera aprobación. Las excepciones se agrupan por repositorio, porque todavía no se sabe qué equipo es dueño de cada uno. EXC-4 está pendiente.

### 2.6 Postura de Azure DevOps (Fase 5)

| ID    | Métrica                      | Fórmula                                                                                 | Meta sugerida               |
| ----- | ---------------------------- | --------------------------------------------------------------------------------------- | --------------------------- |
| POS-1 | Puntaje de cumplimiento      | Reglas que cumplen ÷ reglas evaluables, ponderado por severidad, por proyecto y paquete | ≥ 90 % en `org-baseline`    |
| POS-2 | Desvíos (_drift_)            | Cambios que rompen una regla, por semana                                                | Tendencia a la baja         |
| POS-3 | Tiempo para volver a cumplir | Desde que se detecta el desvío hasta que se corrige                                     | p50 < 3 días                |
| POS-4 | Cumplimiento por marco       | % de controles cumplidos de CIS SSC, OWASP CI/CD, etc.                                  | Según la auditoría objetivo |

### 2.7 Rendimiento del pipeline (¿cuánto cuesta la seguridad?)

| ID     | Métrica                | Fórmula                                                           | Meta sugerida                 |
| ------ | ---------------------- | ----------------------------------------------------------------- | ----------------------------- |
| PERF-1 | Duración del escaneo   | p50 / p95 de la duración de la tarea, por herramienta             | p95 < 5 min                   |
| PERF-2 | Fallos de herramientas | Ejecuciones con algún escáner fallido ÷ ejecuciones               | < 1 %                         |
| PERF-3 | Aciertos de caché      | Ejecuciones que reutilizaron binarios y la base de datos de Trivy | ≥ 80 % en agentes self-hosted |

### 2.8 Salud de la plataforma ShiftGuard (SLOs operativos)

| ID    | Métrica                             | Fuente                                                  | SLO             |
| ----- | ----------------------------------- | ------------------------------------------------------- | --------------- |
| OPS-1 | Disponibilidad de la API del portal | CloudWatch (CloudFront 5xx)                             | 99,5 % mensual  |
| OPS-2 | Latencia de ingesta                 | Desde `PutObject` del SARIF hasta hallazgos en DynamoDB | p95 < 2 min     |
| OPS-3 | Errores de Lambda                   | CloudWatch                                              | < 0,5 %         |
| OPS-4 | Costo mensual                       | AWS Budgets / Cost Explorer                             | ≤ 10 USD (demo) |

## 3. Cómo se calculan

```mermaid
flowchart LR
  RUN["Ejecución del pipeline<br/>report.json + SARIF"] --> ING["λ ingest"]
  POST["Recolector de postura"] --> ING
  ING --> HIST[("findings<br/>firstSeen · lastSeen · fixedAt")]
  ING --> SCANS[("scans<br/>duración · gate · herramientas")]
  EXC[("exceptions + audit")] --> SCH
  HIST --> SCH["λ scheduler diario<br/>packages/core/metrics"]
  SCANS --> SCH
  SCH --> MD[("metrics_daily<br/>repo · proyecto · equipo · org")]
  MD --> PORTAL["Portal: paneles y tendencias"]
  MD --> CSV["Exportación CSV / evidencias"]
  SCH --> CW["CloudWatch: métricas OPS"]
```

- **Ciclo de vida del hallazgo:** un hallazgo pasa a `fixed` cuando un escaneo de la **misma rama y herramienta** ya no lo reporta (por fingerprint). Si vuelve a aparecer, se registra como reapertura.
- **Atribución a PR:** se usa el escaneo del PR (rama de origen) frente a la rama de destino. Lo que aparece en el PR y no en el destino es "introducido por el PR".
- **Agregación por equipo:** sale de los metadatos del repo (`owningTeam`), editables en el portal.

## 4. Qué se puede medir en cada fase

| Fase | Métricas disponibles                                                                                                                                |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Por ejecución: totales por severidad, bloqueantes, suprimidos, excluidos, duración por herramienta, estado del gate (ya incluidos en `report.json`) |
| 2    | Tendencias en el hub de ADO a partir de los builds recientes: EXP-1, PRE-3, PERF-1, nuevos vs. existentes en PRs (PRE-2)                            |
| 3    | Historia completa en AWS: EXP-\*, REM-\*, PRE-\*, COV-1/2, PERF-\*, OPS-\*                                                                          |
| 4    | Portal: todo lo anterior + EXC-*, paneles por equipo, exportación                                                                                   |
| 5    | POS-*, COV-3 y cumplimiento por marco                                                                                                               |

## 5. Paneles del portal

| Panel                    | Audiencia           | Métricas principales                                                   |
| ------------------------ | ------------------- | ---------------------------------------------------------------------- |
| **Ejecutivo**            | CISO, dirección     | EXP-2, EXP-3, REM-2, EXC-2, POS-1 y su tendencia trimestral            |
| **Seguridad (AppSec)**   | Equipo de seguridad | EXP-1/4, REM-1/3, EXC-5/6, PRE-5, POS-2                                |
| **Equipo de desarrollo** | Líderes técnicos    | Sus repos: abiertos, fuera de SLA, PRE-2/4, sus excepciones por vencer |
| **Plataforma**           | DevOps              | COV-\*, PERF-\*, OPS-\*                                                |
