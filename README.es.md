# ShiftGuard

[![CI](https://github.com/jbherre/ShiftGuard/actions/workflows/ci.yml/badge.svg)](https://github.com/jbherre/ShiftGuard/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/jbherre/ShiftGuard/badge)](https://scorecard.dev/viewer/?uri=github.com/jbherre/ShiftGuard)
[![Licencia: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[English](README.md) · **Español**

> Seguridad _shift-left_ para Azure DevOps. Una tarea de pipeline ejecuta los escáneres, une sus
> resultados en un solo SARIF, aplica tu política y tus excepciones con vencimiento, y detiene el
> build según la severidad. Cada ejecución tiene una pestaña **ShiftGuard** para explorar los
> hallazgos.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/portal-overview-dark.png" />
  <img src="docs/images/portal-overview-light.png" alt="Portal de ShiftGuard: un carril por repositorio, una celda por hallazgo y los arreglos que abren la compuerta" />
</picture>

<sub>El portal web con datos de ejemplo. Cada celda es un hallazgo; lo que queda a la izquierda del poste detiene el build. Marca un arreglo y mira qué pipeline se abre.</sub>

| Parte                                        | Estado                                                                                                                                                                 |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tarea de pipeline, pull requests y escáneres | Funciona. Vista previa privada en el Marketplace                                                                                                                       |
| Pestaña del build y hub del proyecto         | Funciona. Vista previa privada en el Marketplace                                                                                                                       |
| AWS: reportes, historial y Security Hub      | Funciona, opcional                                                                                                                                                     |
| Portal web: resumen, pipelines y hallazgos   | Desplegado en una cuenta de prueba, opcional                                                                                                                           |
| Excepciones y auditoría en el portal         | Construido, opcional. El pipeline comprueba quién aprobó cada una con `governance: aws`                                                                                |
| Excepciones con aprobación y sin nube        | Segunda extensión, en vista previa privada. [Falta probarla en una organización real](docs/GOVERNANCE-MODES.es.md#7-lo-que-hay-que-comprobar-en-una-organización-real) |

**[Prueba la demo](https://jbherre.github.io/ShiftGuard/)**: datos inventados, sin cuenta.

[Recorrido rápido](#recorrido-rápido) · [Cómo funciona](#cómo-funciona) · [Instalación](#instalación) · [Desarrollo](#desarrollo) · [Documentación](docs/README.es.md)

## Por qué

Agregar escáneres de seguridad es fácil; convivir con ellos no tanto. Cada uno tiene su propio
formato, su propia escala de severidad y su propia forma de ignorar hallazgos. Los hallazgos
quedan ignorados para siempre y nadie sabe quién aceptó qué riesgo. ShiftGuard pone una sola
política, un solo reporte y un solo proceso de excepciones delante de todos.

## Recorrido rápido

### Saber qué arreglar primero

130 hallazgos no son 130 tareas. ShiftGuard los agrupa por el cambio que los cierra y pone primero
los que desbloquean builds. Cada hallazgo muestra la actualización más pequeña que lo corrige.

![Un hallazgo en el portal: cómo arreglarlo, dónde está y cuándo vence](docs/images/portal-finding.png)

### Aceptar un riesgo, con dueño y fecha

Una excepción cubre un hallazgo hasta una fecha. Quien la pide no la aprueba, los hallazgos altos y
críticos necesitan dos personas, y cada decisión queda en la auditoría. En la demo puedes pedirla
como desarrollador y aprobarla como los demás.

![Una excepción en el portal: la solicitud, las aprobaciones y la decisión](docs/images/portal-request.png)

### En cada ejecución del pipeline

La pestaña **ShiftGuard** muestra qué detuvo el build, archivo por archivo, y permite solicitar una
excepción.

![Pestaña ShiftGuard de un build: carriles por archivo y arreglos que abren la compuerta](docs/images/build-tab.png)

### Para todo el proyecto

El hub compara los pipelines y simula otra política antes de cambiar la tuya.

![Hub del proyecto con el simulador de política, tema oscuro](docs/images/hub-dark.png)

### Además

|                                                         Un pipeline y sus últimos escaneos                                                          |                                         En el teléfono                                         |
| :-------------------------------------------------------------------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------------: |
| <img src="docs/images/portal-pipeline.png" width="560" alt="Un pipeline: sus arreglos, su compuerta y los hallazgos que detuvieron cada escaneo" /> | <img src="docs/images/portal-phone.png" width="200" alt="Resumen del portal en un teléfono" /> |

En español e inglés, con tema claro y oscuro, usable con teclado y probado con axe contra WCAG 2.2 AA.

## Cómo funciona

```mermaid
flowchart LR
    dev[Push o pull request] --> task
    subgraph ado[Azure DevOps]
        task[Tarea ShiftGuard@1] --> scan[Trivy, Checkov,<br/>Gitleaks, Opengrep]
        scan -- SARIF --> norm[Normaliza]
        norm --> policy[Política y<br/>excepciones aprobadas]
        policy --> gate{Gate de severidad}
        gate --> views[Pestaña, hub<br/>y comentario en el PR]
    end
    subgraph aws[AWS, opcional]
        s3[(S3 reportes)] --> ingest[Lambda ingest]
        ingest --> db[(DynamoDB)]
        ingest --> hub[Security Hub]
        db --> api[Lambda API]
        api --> portal[Portal web]
    end
    gate -- reporte, OIDC --> s3
```

1. **Instalación verificada.** Las versiones de los escáneres están fijadas en `tools.lock.json`,
   que va empaquetado dentro de la tarea. Cada descarga, y cada uso de la caché, se verifica con
   su SHA-256 antes de ejecutarse.
2. **Escaneo.** Cada escáner corre desde la raíz del repositorio con un entorno mínimo: sin
   variables ni secretos del pipeline y sin telemetría. Además, su salida no puede inyectar
   comandos `##vso`.
3. **Normalización.** Los resultados pasan a un solo modelo, con una sola escala de severidad.
   Los fingerprints sobreviven a cambios de línea, así que las excepciones no se rompen cuando
   el código se mueve.
4. **Política.** `shiftguard.yml` puede hacerla más estricta. Las excepciones salen solo de un
   registro central, donde [otra persona las aprobó](#excepciones-con-aprobación-opcional).
5. **Gate.** El build falla si hay hallazgos con severidad igual o mayor al umbral. Si un
   escáner no puede correr, el gate **falla cerrado** (_fail-closed_).
6. **Publicación.** Se publican:
   - el resumen del run;
   - los issues en el pipeline, con archivo y línea;
   - el SARIF combinado, como artefacto `CodeAnalysisLogs`;
   - el reporte que alimenta la pestaña.

## Instalación

1. Instala **ShiftGuard** (publisher `jcbherre`) desde el Visual Studio Marketplace en tu
   organización de Azure DevOps. Durante la vista previa, pide que se comparta con tu organización.
2. Agrega la tarea a un pipeline que corra en Linux:

```yaml
pool:
  vmImage: ubuntu-latest # Checkov necesita glibc 2.38+ (Ubuntu 24.04)

steps:
  - checkout: self
  - task: ShiftGuard@1
    name: shiftguard
    inputs:
      failOnSeverity: high # critical | high | medium | none
```

| Input                  | Por defecto                       | Descripción                                                                                                                               |
| ---------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `tools`                | de `shiftguard.yml`, si no `auto` | `auto` (cada escáner corre solo si el repo tiene archivos para él) o lista separada por comas: `trivy`, `checkov`, `gitleaks`, `opengrep` |
| `failOnSeverity`       | de `shiftguard.yml`, si no `high` | `critical`, `high`, `medium` o `none` (solo reporta)                                                                                      |
| `configFile`           | `shiftguard.yml` si existe        | Archivo de política, relativo a la raíz del repositorio                                                                                   |
| `governance`           | `none`                            | Registro de excepciones aprobadas: `none`, `azure-devops` o `aws` (ver abajo)                                                             |
| `exceptionsDirectory`  | vacío                             | Con `aws`: carpeta donde un paso anterior dejó las excepciones aprobadas                                                                  |
| `pullRequest`          | `comment-and-status`              | En builds de PR de Azure Repos: `comment-and-status`, `status` u `off` (ver abajo)                                                        |
| `language`             | `en`                              | Idioma del resumen del run y del comentario y el estado del pull request: `en` o `es`. El log queda en inglés                             |
| `publishSarifArtifact` | `true`                            | Publica el SARIF combinado como artefacto `CodeAnalysisLogs`                                                                              |

La tarea publica tres variables de salida:

- `ShiftGuardGateStatus`: `passed`, `passed-with-issues` o `failed`.
- `ShiftGuardBlocking`: cuántos hallazgos bloquean el build.
- `ShiftGuardReportDir`: carpeta con `shiftguard-report.json` y `shiftguard.sarif`, para pasos posteriores.

Se leen con el nombre del paso, por ejemplo `$(shiftguard.ShiftGuardGateStatus)`.

Los inputs de la tarea tienen prioridad sobre `shiftguard.yml`, y este sobre los valores por
defecto. El log muestra de dónde salió cada valor efectivo.

### AWS Security Hub (opcional)

Envía el reporte de cada build de la rama principal a AWS Security Hub con credenciales temporales (OIDC, sin llaves guardadas). Terraform crea todo desde `infra/`; la guía, con cada servicio de AWS, su costo y sus límites, está en [docs/AWS.es.md](docs/AWS.es.md).

### Portal web (opcional)

Un solo lugar para los pipelines de todos los proyectos, con inicio de sesión, MFA y roles. También puedes probarlo en tu computador con datos de ejemplo (ver [Desarrollo](#desarrollo)). Guía: [docs/PORTAL.es.md](docs/PORTAL.es.md).

### Excepciones con aprobación (opcional)

Las excepciones nunca viven en el repositorio al que se refieren, porque quien escribe el código podría aprobar las suyas. Se guardan en un registro central, y la tarea comprueba en cada escaneo quién aprobó cada una:

| `governance`   | Dónde se piden y se aprueban                            | Requiere                                     |
| -------------- | ------------------------------------------------------- | -------------------------------------------- |
| `none`         | En ninguna parte: no se aplica ninguna excepción        | Nada (por defecto)                           |
| `azure-devops` | En Azure DevOps, con la extensión ShiftGuard Governance | Un repositorio `shiftguard-config`, sin nube |
| `aws`          | En el portal web                                        | El despliegue en AWS                         |

Sin permiso sobre ese registro, nadie puede silenciar un hallazgo. Guía: [docs/GOVERNANCE-MODES.es.md](docs/GOVERNANCE-MODES.es.md).

### Hub del proyecto

**ShiftGuard**, en el menú del proyecto, lo reúne todo: Overview y, con la extensión ShiftGuard Governance, Exceptions, Findings, Audit y Setup ([ADR 0014](docs/adr/0014-one-section-in-azure-devops.es.md)). Abre en pantalla completa, con un botón para salir. **Overview** muestra el último resultado de cada pipeline del proyecto que usa ShiftGuard (sin validaciones de PR), leído de los reportes de los builds recientes:

- **Overview:** gate, hallazgos bloqueantes y conteos por severidad de cada pipeline, con **Scan now** para encolar un build en la rama por defecto (tras confirmar).
- **Trends:** hallazgos activos por severidad y día, de un pipeline o de todo el proyecto.
- **Policy simulator:** cuántos pipelines fallarían con otro umbral o alcance `gateOn`.
- **Scanners:** versiones de los escáneres del último build de cada pipeline frente a las fijadas.
- **Training:** las debilidades (CWE) más frecuentes, con enlaces a MITRE y a los OWASP Cheat Sheets.

No tiene backend: cada usuario ve solo los pipelines que ya puede ver.

### Pull requests

En los builds de pull requests de Azure Repos, ShiftGuard:

- Publica el status **`shiftguard/gate`** en la última iteración. Agrégalo como status obligatorio
  en la política de la rama (_Status checks → Add status policy_) para impedir el merge con
  hallazgos bloqueantes.
- Mantiene **un solo** comentario de resumen actualizado. El hilo queda activo mientras algo
  bloquea y se resuelve solo cuando el gate pasa.

- Compara con el último reporte de ShiftGuard de la **rama destino** (mismo pipeline): cada
  hallazgo queda marcado como **nuevo** o existente por su huella, y el comentario muestra cuántos
  son nuevos y cuántos se corrigieron. Con `gateOn: new` solo bloquean los nuevos ("clean as you
  code"); si no hay reporte base, cualquier hallazgo puede bloquear.
- Lista los **cambios materiales** que necesitan revisión de seguridad aunque ningún escáner
  encuentre nada: la política de ShiftGuard, definiciones de pipelines, archivos de exclusión de
  escáneres y code owners; también menciona manifiestos de dependencias y archivos de
  infraestructura.

Usa el token de corta duración del propio job, nunca un PAT. La identidad del servicio de build
(`<Proyecto> Build Service`) necesita **Contribute to pull requests** en el repositorio. Si la
publicación falla, la tarea deja una advertencia: el resultado del gate nunca depende de ella. Los
repositorios de GitHub se omiten, porque requerirían una credencial de GitHub.

## Configuración: `shiftguard.yml`

```yaml
version: 1

failOnSeverity: medium # más estricto que el valor por defecto, high
opengrep:
  rules: [security/opengrep] # opcional: reglas propias, sumadas al paquete incluido

# Hace una regla más severa en este repositorio.
severityOverrides:
  CKV_DOCKER_7: high
```

Este archivo es del repositorio, así que quien escribe el código puede cambiarlo. Por eso solo puede
hacer el gate **más estricto**. La tarea ignora, y lo dice en el log, cualquier `exceptions`, `exclude`,
lista de `tools`, severidad más baja o umbral más permisivo que el valor por defecto.

Las carpetas que no cuentan en todo un proyecto, y su umbral mínimo, van en el repositorio central
([docs/GOVERNANCE-MODES.es.md](docs/GOVERNANCE-MODES.es.md#2-repositorio-de-configuración)).

### Reglas de las excepciones

Duración máxima de una excepción, según su tipo y la severidad del hallazgo:

| Tipo                  | Crítica | Alta | Media | Baja / info |
| --------------------- | ------: | ---: | ----: | ----------: |
| `false-positive`      |    365d | 365d |  365d |        365d |
| `remediation-pending` |     14d |  30d |   90d |        180d |
| `risk-acceptance`     |     30d |  90d |  180d |        365d |

- El alcance no admite comodines. Los secretos solo se pueden exceptuar como `false-positive`.
- Las excepciones **vencen**: después de `expires`, el hallazgo vuelve a bloquear. La pestaña y
  el resumen avisan 14 días antes.
- Quien pide una excepción no la aprueba y, una vez aprobada, el **siguiente escaneo la aplica solo**.
- Los hallazgos suprimidos siguen visibles, con el ID de la excepción, quién la aprobó y cuándo vence.

Proceso completo: [docs/security/exception-management.es.md](docs/security/exception-management.es.md).

## Diseño de seguridad

- **Mínimo privilegio:**
  - La extensión solo pide `vso.build_execute`, que incluye `vso.build` (lectura). "Escanear ahora" solo encola si el usuario ya tiene ese permiso ([ADR 0008](docs/adr/0008-hub-build-execute-scope.es.md)).
  - La pestaña y el hub leen los reportes con la sesión del propio usuario.
  - La extensión no guarda tokens y no se usan PATs.
- **Cadena de suministro:**
  - Versiones de escáneres fijadas y verificadas con SHA-256.
  - Dependencias npm con versión exacta y scripts de instalación desactivados.
  - GitHub Actions fijadas por commit.
  - CodeQL, OpenSSF Scorecard y Dependabot con periodo de espera.
- **Portal:**
  - El navegador nunca recibe tokens.
  - Content Security Policy estricta con Trusted Types; cada página se prueba en un navegador real con esa política.
- **Entrada no confiable:**
  - El SARIF y el adjunto del reporte se validan con esquemas y límites de tamaño.
  - Las rutas no pueden salir del repositorio.
  - Solo se muestran enlaces `https`.
- **Dogfooding:** el CI escanea este repositorio con la tarea compilada en la misma ejecución.

Modelo de amenazas: [docs/security/threat-model.es.md](docs/security/threat-model.es.md).

## Probar el demo

[`demo/`](demo/) es una aplicación vulnerable a propósito:

- Django, lodash y express en versiones viejas.
- Un Dockerfile inseguro.
- En Terraform, un S3 público y security groups abiertos.

Cópiala a un repositorio de Azure DevOps y ejecuta [`demo/azure-pipelines.yml`](demo/azure-pipelines.yml).
El gate falla con unos 140 hallazgos. Ninguno queda suprimido: para probar una excepción hace falta un
[registro central](#excepciones-con-aprobación-opcional).

## Estructura del repositorio

```text
packages/core     Normalización SARIF, política, excepciones y gate (TypeScript puro, 99 % de cobertura)
tasks/shiftguard  La tarea de pipeline ShiftGuard@1 (azure-pipelines-task-lib)
packages/design   Interfaz compartida: componentes, temas, movimiento y textos en dos idiomas (React 19)
ui                La pestaña del build y el hub, dentro de Azure DevOps
portal            El portal web (React 19 + Vite, estático)
governance        Segunda extensión: solicitudes y aprobaciones dentro de Azure DevOps
services          Lambdas de AWS: ingesta de reportes, API del portal, copia de auditoría y registro de excepciones
demo              Ejemplo vulnerable a propósito y su pipeline
docs              Plan, arquitectura, ADRs, modelo de amenazas, proceso de excepciones
infra             Infraestructura de AWS con Terraform
design            Prototipo aprobado de la interfaz
```

## Desarrollo

```bash
nvm use                  # Node 24 LTS
npm ci                   # solo el lockfile, sin scripts de instalación
npm run verify           # formato, lint, tipos y pruebas con cobertura
npm run package          # compila la tarea y la UI, genera .out/*.vsix
npm run package:governance   # lo mismo para ShiftGuard Governance
npm run dev -w @shiftguard/governance  # hub de gobierno con datos de ejemplo, http://localhost:5190
npm run dev -w @shiftguard/ui          # pestaña y hub (?view=hub), http://localhost:5173
npm run dev -w @shiftguard/portal      # portal con datos de ejemplo, sin AWS, http://localhost:5174
npm run e2e -w @shiftguard/portal      # pruebas en navegador y accesibilidad (requiere Google Chrome)
npm run screenshots -w @shiftguard/portal   # vuelve a tomar las imágenes de esta página
```

### Publicar una versión

```bash
npm run release -- patch --dry-run   # sube versión, valida y empaqueta; restaura todo y no publica
npm run release -- patch             # lo mismo y además publica en el Marketplace (minor | major | keep)
npm run release -- keep --governance  # ShiftGuard Governance, que lleva su propia versión
```

El script sube la extensión y la tarea a la misma versión (los agentes solo vuelven a descargar
una tarea cuando cambia su versión), corre las mismas validaciones que el CI, empaqueta y publica
con `tfx`. Pide el PAT del Marketplace sin mostrarlo en pantalla, o lo lee de
`AZURE_DEVOPS_EXT_PAT`, en el entorno o en `.env` (copia `.env.example`; git lo ignora). Crea el PAT solo con el permiso **Marketplace (Publish)** y vencimiento
corto. Si todo sale bien, crea un commit local y la etiqueta `vX.Y.Z`; el push lo haces tú.

## Hoja de ruta

| Fase | Alcance                                                                                    |
| ---- | ------------------------------------------------------------------------------------------ |
| 1    | Tarea con Trivy y Checkov, SARIF, gate, excepciones, pestaña del run y demo ✅             |
| 2    | Gitleaks y Opengrep, integración con pull requests, hub de proyecto con tendencias ✅      |
| 3    | AWS: Security Hub (ASFF), S3 para SARIF, Inspector para ECR y OIDC sin llaves guardadas ✅ |
| 4    | Portal web: hallazgos y arreglos ✅, excepciones y auditoría ✅, avisos                    |
| 5–6  | Postura de Azure DevOps y creación estandarizada de repos y pipelines desde blueprints     |

Toda la documentación, por tema: [docs/README.es.md](docs/README.es.md).

Detalles: [docs/PLAN.es.md](docs/PLAN.es.md) · [docs/ARCHITECTURE.es.md](docs/ARCHITECTURE.es.md) ·
[docs/POSTURE.es.md](docs/POSTURE.es.md) · [docs/PROVISIONING.es.md](docs/PROVISIONING.es.md) ·
[docs/METRICS.es.md](docs/METRICS.es.md).

## Contribuir y seguridad

Consulta [CONTRIBUTING.es.md](CONTRIBUTING.es.md). Reporta vulnerabilidades en privado como se
describe en [SECURITY.es.md](SECURITY.es.md).

## Licencia

[MIT](LICENSE) © 2026 Juan Camilo Barrientos Herrera
