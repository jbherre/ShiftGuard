# Estándar de repositorios y autoservicio

[English](REPOSITORY-STANDARD.md) · **Español**

> **Aprobada (2026-12-25). Se construye por pasos, ver la sección 6.** Amplía [POSTURE.es.md](POSTURE.es.md) (qué se revisa), [PROVISIONING.es.md](PROVISIONING.es.md) (cómo se crea) y [exception-management.es.md](security/exception-management.es.md) (cómo se aprueba).

## 1. Qué estrategia de ramas usa un repositorio

**Se declara, y ShiftGuard comprueba que sea verdad.** Adivinarla solo por los nombres falla: un repositorio puede tener una rama `develop` abandonada hace un año.

La declaración va en `shiftguard.yml`, que ya existe y ya se revisa en cada pull request:

```yaml
repository:
  branching: gitflow # main-only | gitflow | environments
```

No va en el nombre del repositorio: la estrategia puede cambiar, y renombrar un repositorio rompe enlaces, clones y pipelines.

### Estrategias admitidas

| Estrategia     | Ramas permanentes       | Las ramas cortas salen de         | Cómo llega a producción           |
| -------------- | ----------------------- | --------------------------------- | --------------------------------- |
| `main-only`    | `main`                  | `main`                            | Pull request a `main`             |
| `gitflow`      | `main`, `develop`       | `develop` (`hotfix/*`, de `main`) | `release/*` o `hotfix/*` a `main` |
| `environments` | `main`, `qa`, `develop` | `develop` (`hotfix/*`, de `main`) | `develop` → `qa` → `main`         |

Para repositorios nuevos se recomienda `main-only`: menos ramas que proteger, integrar y mantener al día. Los ambientes se separan mejor con etapas del pipeline y aprobaciones que con ramas.

### Si no está declarada, se deduce

| Señal                                               | Peso | Qué indica                                                           |
| --------------------------------------------------- | ---: | -------------------------------------------------------------------- |
| Destino de los pull requests de los últimos 90 días |   40 | Todos a `main`: `main-only`. A `develop`: `gitflow` o `environments` |
| Ramas permanentes con actividad reciente            |   30 | `qa` activa: `environments`. Sin actividad en 90 días, no cuenta     |
| Pull requests entre ramas permanentes               |   20 | `develop` → `qa`: `environments`. `release/*` → `main`: `gitflow`    |
| Nombres de las ramas cortas                         |   10 | `release/*` y `hotfix/*` apoyan `gitflow`                            |

Con 70 puntos o más se propone la estrategia y se explica por qué. Con menos, el repositorio queda **sin determinar** y su dueño elige. Una deducción nunca bloquea un build: solo lo que está declarado se exige. Los pesos son un punto de partida y se ajustan con repositorios reales.

## 2. Nombres

| Qué           | Patrón                       | Ejemplo                         |
| ------------- | ---------------------------- | ------------------------------- |
| Repositorio   | `{equipo}-{sistema}-{tipo}`  | `pagos-checkout-api`            |
| Funcionalidad | `feature/{ticket}-{resumen}` | `feature/1234-pago-con-tarjeta` |
| Corrección    | `bugfix/{ticket}-{resumen}`  | `bugfix/1300-redondeo-iva`      |
| Urgencia      | `hotfix/{ticket}-{resumen}`  | `hotfix/1310-caida-login`       |
| Versión       | `release/{semver}`           | `release/2.4.0`                 |

Tipos de repositorio: `api`, `web`, `job`, `lib`, `infra`. Todo en minúsculas, con guiones. Las ramas que crean los bots (`dependabot/`, `renovate/`) quedan fuera de la regla.

## 3. Reglas nuevas

| ID        | Regla                                                                        | Severidad | ¿Remediable?                |
| --------- | ---------------------------------------------------------------------------- | --------- | --------------------------- |
| SG-BR-001 | La estrategia está declarada                                                 | medium    | Sí, con un pull request     |
| SG-BR-002 | Existen las ramas permanentes de su estrategia                               | high      | Sí                          |
| SG-BR-003 | **Todas** las ramas permanentes están protegidas, no solo `main`             | high      | Sí                          |
| SG-BR-004 | No hay ramas permanentes de más (`master` junto a `main`)                    | medium    | No: puede perderse trabajo  |
| SG-BR-005 | A `main` solo llegan cambios por el camino de su estrategia                  | high      | Sí, con validación en el PR |
| SG-BR-006 | Los nombres de las ramas cortas siguen el patrón                             | low       | En parte (nota)             |
| SG-BR-007 | No hay ramas cortas sin cambios desde hace más de 90 días                    | low       | No: decide su dueño         |
| SG-BR-008 | La rama por defecto es la que corresponde: `main`, o `develop` con `gitflow` | medium    | Sí                          |

Nota: Azure DevOps no valida nombres con expresiones regulares. Permite limitar en qué carpetas (`feature/`, `release/`) se crean ramas; el resto se comprueba en el pull request.

En el portal, cada repositorio mostraría su estrategia, si la cumple y qué falta, junto a su código vulnerable.

## 4. De dónde salen los datos

| Opción                                 | Qué ve                               | Qué necesita                                                                    |
| -------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------- |
| **A. La tarea del pipeline** (primero) | Solo los repositorios que ya escanea | Nada nuevo: usa el token temporal del build. Falta probar que lea las políticas |
| **B. Recolector central** (después)    | Todos, también los que nadie escanea | Una identidad de solo lectura en Entra ID, y la organización conectada a él     |

Se empieza por A porque da valor sin identidades nuevas. B hace falta para encontrar los repositorios que nadie escanea.

## 5. Autoservicio y administración: dónde vive cada cosa

**Todo se gestiona en el portal. Azure DevOps solo tiene accesos directos.** El hub, donde ya trabaja el desarrollador, enlaza al portal con los datos puestos. Repetir formularios y aprobaciones en dos sitios duplica la seguridad que hay que mantener.

| Quién         | Qué hace en el portal                                                              |
| ------------- | ---------------------------------------------------------------------------------- |
| Desarrollador | Pide una excepción, un repositorio, un pipeline o un acceso, y sigue su estado     |
| Aprobador     | Ve su bandeja, compara lo pedido con la política y aprueba o rechaza con un motivo |
| Administrador | Gestiona plantillas, estándares, políticas y conexiones; no aprueba riesgos        |
| Auditor       | Consulta quién pidió, quién aprobó y qué se creó                                   |

Todas las solicitudes comparten un motor: borrador → enviada → en revisión → aprobada → aplicada, con vencimiento y registro que no se puede editar. Así, un tipo nuevo de solicitud es un formulario y una regla de aprobación, no otro sistema. **Nadie aprueba lo que pidió.**

### GitOps para lo que se crea, con el portal como entrada

| Qué                                       | Dónde queda la verdad                               | Por qué                                                                       |
| ----------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------- |
| Repositorios, ramas, pipelines y permisos | Git: repositorio `ado-platform`, con Terraform      | Se revisa antes de aplicar, se puede revertir y se detecta lo cambiado a mano |
| Solicitudes y aprobaciones                | Base de datos del portal                            | Son un proceso con estados, bandejas y vencimientos; Git no sirve para eso    |
| Excepciones                               | Base de datos, y copiadas a `shiftguard.yml` por PR | El pipeline las lee del repositorio y las contrasta con el registro           |

Quien pide llena un formulario; no necesita saber Git, YAML ni Terraform.

```mermaid
sequenceDiagram
  actor Dev as Desarrollador
  participant P as Portal
  actor Ap as Aprobador
  participant CI as Pipeline de plataforma
  participant G as Git (ado-platform)
  participant ADO as Azure DevOps

  Dev->>P: pide "pagos-checkout-api", estrategia main-only
  P->>P: valida nombre, equipo y política
  Ap->>P: aprueba
  CI->>P: recoge lo aprobado (OIDC, sin claves)
  CI->>G: guarda la definición, con el número de solicitud
  CI->>CI: terraform plan, y comprueba que solo haga lo aprobado
  CI->>ADO: terraform apply: repositorio, ramas, protección y pipeline
  CI->>P: informa del resultado, con enlaces
```

- **El pipeline recoge; el portal no empuja.** Si alguien comprometiera el portal, no encontraría credenciales de Azure DevOps.
- **Una sola aprobación.** La del portal vale para lo normal. Solo pide otra revisión en Git lo que el plan muestre fuera de lo aprobado, como borrar algo o ampliar permisos.
- **Cada noche** se compara Git con Azure DevOps. Lo cambiado a mano aparece como desvío en el portal.

Esto cambia lo previsto en [PROVISIONING.es.md](PROVISIONING.es.md), donde el portal abría el pull request con el token del usuario: hoy el login es de Cognito y ese token no existe. Se registrará en un ADR al construir el paso 3.

## 6. Orden propuesto

| Paso | Qué incluye                                                                      | Depende de                                     |
| ---- | -------------------------------------------------------------------------------- | ---------------------------------------------- |
| 1    | **4b:** motor de solicitudes, excepciones, bandeja de aprobación y auditoría     | Portal actual                                  |
| 2    | **5a:** estrategia de ramas: declaración, deducción, reglas y vista en el portal | Nueva versión de la extensión                  |
| 3    | **5b:** creación de repositorios con el estándar                                 | Pasos 1 y 2, y permiso del pipeline para crear |
| 4    | **5c:** recolector central, accesos y remediación                                | Identidad de Entra ID                          |

Los pasos 1 a 3 no añaden costo fijo en AWS: usan los mismos servicios de pago por uso.
