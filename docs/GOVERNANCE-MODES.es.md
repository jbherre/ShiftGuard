# Dos formas de gobernar: con AWS o solo con Azure DevOps

[English](GOVERNANCE-MODES.md) · **Español**

> Las decisiones están en el [ADR 0013](adr/0013-governance-modes.es.md). El código está listo y probado con un Azure DevOps simulado; falta comprobarlo en una organización real ([sección 7](#7-lo-que-hay-que-comprobar-en-una-organización-real)).

## 1. La idea

Las solicitudes, sus reglas y sus pantallas son las mismas. Cambia dónde se guardan y quién hace cumplir las reglas.

| Pieza                  | Con AWS                           | Solo Azure DevOps                                      |
| ---------------------- | --------------------------------- | ------------------------------------------------------ |
| Pantallas              | Portal web                        | Hub dentro de Azure DevOps, con los mismos componentes |
| Reglas                 | `packages/core`                   | `packages/core`                                        |
| Solicitudes            | DynamoDB                          | Archivos JSON en el repositorio `shiftguard-config`    |
| Quién las hace cumplir | El API                            | Las políticas de rama, y la tarea al escanear          |
| Aprobar                | Botón del portal                  | Aprobar un pull request, desde el hub o desde Repos    |
| Auditoría              | Tabla y copia protegida en S3     | Historial de Git, votos y comentarios del pull request |
| Avisos                 | Pendientes (4c)                   | Los correos que Azure DevOps ya envía                  |
| Costo                  | Pago por uso, unos dólares al mes | Sin nube; ver licencias en la sección 6                |

El ADR 0001 descartó un hub sin backend porque sus reglas correrían en el navegador. **Aquí no es así: las reglas las aplica el servidor de Azure DevOps**, porque nada entra en `main` sin cumplir las políticas de rama.

## 2. Repositorio de configuración

```text
shiftguard-config/
├─ shiftguard.json                                  # equipos que aprueban y umbral mínimo
├─ requests/
│  ├─ one-approval/EXC-2026-0041.<repositorio>.<huella>.json
│  └─ two-approvals/EXC-2026-0042.<repositorio>.<huella>.json
└─ revocations/EXC-2026-0041.json
```

Un archivo por solicitud evita conflictos entre personas. La carpeta decide a quién se le pide aprobar, y el nombre lleva un código del repositorio y la huella del hallazgo, lo que permite que cada escaneo abra solo los archivos que le interesan. Los archivos solo se agregan: revocar es agregar otro.

En `shiftguard.json` hay dos ajustes opcionales para todo el proyecto: `failOnSeverity`, el umbral mínimo que ningún repositorio puede relajar, y `exclude`, las carpetas que no se cuentan (por ejemplo, `**/vendor/**`).

### El pull request es la solicitud

| Estado en ShiftGuard | En Azure DevOps                                    |
| -------------------- | -------------------------------------------------- |
| Enviada              | Pull request abierto, con el JSON nuevo            |
| Cambios pedidos      | Voto "Waiting for author"                          |
| Aprobada             | Pull request completado: el archivo está en `main` |
| Rechazada o retirada | Pull request abandonado, con su comentario         |
| Revocada             | Otro pull request que agrega `revocations/<id>`    |
| Por vencer o vencida | Se calcula con la fecha del archivo                |

Quien pide sigue viendo un formulario: el hub crea la rama, el archivo y el pull request con la identidad de esa persona. No hay PAT.

### Work items: seguimiento, no aprobación

Son opcionales: el campo Ticket de la solicitud enlaza el que sigue el plan de corrección. **No sirven como prueba de aprobación:** las reglas de proceso no pueden exigir que quien aprueba sea distinto de quien pide, y hay permisos para saltárselas.

## 3. Cómo se hace cumplir

| Regla                             | Control                                                                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Nadie aprueba lo suyo             | Política de rama: el voto de quien crea el pull request, o de quien hizo el último push, no cuenta                  |
| Aprueba quien tiene autoridad     | Equipo revisor obligatorio por carpeta: seguridad en todas, y dueño del riesgo en `two-approvals/`                  |
| Dos personas distintas            | La tarea exige dos personas distintas al escanear, y la extensión avisa si alguien está en los dos equipos          |
| Lo aprobado es lo que se leyó     | Un push nuevo borra los votos. El pull request trae un solo archivo, y su regla y su archivo son los del hallazgo   |
| La severidad declarada es la real | La tarea la compara con el hallazgo: si es más alta, exige lo que pide esa severidad y, si no se cumple, no suprime |
| La duración es la permitida       | Se mide desde que se completó el pull request, con el máximo de la severidad del escaneo                            |
| Nadie escribe directo en `main`   | Pull request obligatorio; nadie recibe permiso para saltarse políticas ni forzar un push                            |

**La última palabra la tiene la tarea.** En cada escaneo lee `main`, vuelve a validar formato, alcance, fecha y quién votó en el pull request, y ante cualquier duda **no suprime**. No depende solo de una validación del pull request, porque su autor podría cambiar ese YAML.

**Solo sirve el merge _squash_,** que deja un único commit por solicitud. Con otro tipo de merge, la tarea no puede relacionar el archivo con sus votos y no lo aplica. El asistente deja solo esa opción.

El hub incluye un asistente que crea estas políticas y una revisión que avisa si alguien las cambió.

### Puesta en marcha sin nube

1. Con la extensión ShiftGuard 1.7 o posterior ya instalada, instala **ShiftGuard Governance** desde el Marketplace. Durante la vista previa, pide que se comparta con tu organización.
2. Crea en el proyecto un repositorio **vacío** llamado `shiftguard-config`, y dos equipos sin miembros en común: seguridad y dueños del riesgo.
3. En **ShiftGuard → Setup**, en el menú del proyecto, elige los dos equipos. El asistente crea el archivo y las políticas; quien lo usa necesita el permiso _Edit policies_.
4. Da permiso de lectura sobre `shiftguard-config` a la identidad de compilación del proyecto y usa la tarea como se muestra a continuación.

![Una solicitud en la extensión: qué se pide, el hallazgo y qué aprobaciones faltan](images/governance-request.png)

![La configuración: quién aprueba, qué protecciones tiene el repositorio y qué pipelines usan el registro](images/governance-setup.png)

## 4. Cómo se elige

En la entrada `governance` de la tarea (extensión 1.6 o posterior):

```yaml
jobs:
  - job: seguridad
    uses:
      repositories: [shiftguard-config] # da acceso de lectura al token del job
    steps:
      - checkout: self
      - task: ShiftGuard@1
        inputs:
          governance: azure-devops # none (por defecto) | azure-devops | aws
```

`uses` necesita el repositorio declarado en `resources`:

```yaml
resources:
  repositories:
    - repository: shiftguard-config
      type: git
      name: shiftguard-config
```

- `none`: no hay registro, así que no se aplica ninguna excepción. Es el valor por defecto.
- `azure-devops`: excepciones aprobadas en `shiftguard-config`.
- `aws`: excepciones aprobadas en el portal. Un paso anterior las descarga ([AWS.es.md](AWS.es.md)).
- **`shiftguard.yml` solo puede endurecer el gate**, siempre. `exceptions`, `exclude`, `tools`, un umbral más permisivo o una severidad más baja no se aplican, y el log lo dice: serían excepciones que nadie aprobó.
- **Un solo repositorio por job:** con registro, la tarea comprueba que la carpeta analizada sea la del repositorio que nombra el build. Con varios `checkout`, o si otro repositorio disparó el pipeline, no aplica ninguna excepción y el log lo dice.
- **`file` ya no existe** (versión 1.8, [ADR 0015](adr/0015-central-exceptions.es.md)): un pipeline que todavía lo use funciona como con `none` y muestra un aviso.

**Para cambiar de modo:** exporta en uno e importa en el otro. Cada excepción se vuelve a pedir y a aprobar en el destino. El archivo exportado conserva quién la había aprobado y cuándo, como referencia y no como prueba.

## 5. Qué se pierde sin nube

- **Un administrador del proyecto puede cambiar las políticas.** El registro de auditoría de la organización, que lo mostraría, solo existe si está conectada a Entra ID, viene apagado y guarda 90 días. Con AWS, la copia protegida está fuera del alcance de Azure DevOps.
- **Una sola organización**, y aprobadores con cuenta en ella.
- **Sin Security Hub ni imágenes de ECR.**
- **Tendencias** limitadas por la retención de los builds.
- **Tareas diarias**, como avisar de vencimientos: con un pipeline programado.

**Recomendación:** solo Azure DevOps para un equipo o una organización que no puede crear nada en la nube; AWS cuando hay varias organizaciones, auditores externos o se exige evidencia que ni un administrador pueda alterar.

## 6. Permisos y licencias

- **Extensión aparte, "ShiftGuard Governance".** Crear ramas y pull requests exige el permiso `vso.code_write`, que Azure DevOps marca como de alto privilegio. Si fuera en la extensión actual, se le pediría también a quien solo escanea.
- **Aprobadores con licencia Basic** en proyectos privados: Stakeholder no accede a Repos. Las 5 primeras Basic son gratis.
- **Cada pipeline declara el repositorio de configuración** con `uses`, porque las organizaciones nuevas limitan el token del build a los repositorios declarados.

## 7. Lo que hay que comprobar en una organización real

La documentación oficial no lo aclara del todo. La última columna dice qué pasa si la respuesta no es la esperada.

| Pregunta                                                                 | Si la respuesta es otra                                                                                              |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| ¿Un solo voto cumple dos equipos cuando alguien está en ambos?           | Nada: la tarea exige dos personas distintas en cualquier caso                                                        |
| ¿El token del job lee `shiftguard-config`, con y sin `uses`?             | El paso falla y explica qué permiso falta; no se suprime nada                                                        |
| ¿Una sola llamada crea la rama y el archivo, y falla si ya existe?       | Habría que crear la rama primero; hoy la extensión depende de este caso                                              |
| ¿Governance puede poner sus entradas en la sección de la otra extensión? | Vuelve a _Repos_, y el menú de las vistas las sigue uniendo ([ADR 0014](adr/0014-one-section-in-azure-devops.es.md)) |

### La prueba, paso a paso

Hacen falta tres cuentas con licencia Basic: quien pide, seguridad y dueño del riesgo. Usa un proyecto de prueba.

1. Sigue la [puesta en marcha](#puesta-en-marcha-sin-nube). En **Setup**, las cuatro protecciones deben quedar en verde.
2. Copia `demo/` a un repositorio nuevo del proyecto y crea un pipeline con [`azure-pipelines.governance.yml`](../demo/azure-pipelines.governance.yml).
3. Haz estas pruebas en orden, cada una con la cuenta que dice:

| #   | Quién            | Qué hace                                                          | Qué debe pasar                                                             |
| --- | ---------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1   | Quien pide       | Ejecuta el pipeline                                               | Falla por los hallazgos, no por permisos. El log dice `Suppressed: 0`      |
| 2   | Quien pide       | En **ShiftGuard → Findings**, pide una excepción de uno **medio** | Se abre un pull request en `shiftguard-config` con un solo archivo         |
| 3   | Quien pide       | Aprueba su propio pull request en Repos                           | No se completa: su voto no cuenta                                          |
| 4   | Seguridad        | Lo aprueba en **Exceptions**                                      | Se completa solo, con _squash_                                             |
| 5   | Quien pide       | Ejecuta el pipeline otra vez                                      | `Suppressed: 1`                                                            |
| 6   | Quien pide       | Pide otra, de un hallazgo **alto**. Seguridad la aprueba          | Sigue abierta: falta el dueño del riesgo                                   |
| 7   | Dueño del riesgo | La aprueba. Se ejecuta el pipeline                                | `Suppressed: 2`, y uno menos en `Blocking`                                 |
| 8   | Quien pide       | Revoca la primera, y seguridad lo aprueba                         | En el siguiente escaneo, `Suppressed: 1`                                   |
| 9   | Quien pide       | Quita `resources` y `uses` del YAML y ejecuta                     | Falla y dice qué permiso falta, o funciona si la organización no lo limita |

Si algo sale distinto, guarda el log del paso ShiftGuard y el enlace al pull request.

## Fuentes

- [Políticas de rama](https://learn.microsoft.com/azure/devops/repos/git/branch-policies)
- [Permisos de una extensión](https://learn.microsoft.com/azure/devops/extend/develop/manifest)
- [Token de los pipelines](https://learn.microsoft.com/azure/devops/pipelines/process/access-tokens)
- [Acceso Stakeholder](https://learn.microsoft.com/azure/devops/organizations/security/stakeholder-access)
- [Reglas de work items](https://learn.microsoft.com/azure/devops/organizations/settings/work/rule-reference)
- [Auditoría de la organización](https://learn.microsoft.com/azure/devops/organizations/audit/azure-devops-auditing)
