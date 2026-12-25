# Dos formas de gobernar: con AWS o solo con Azure DevOps

> **Propuesta, pendiente de aprobación.** Hoy existe el modo con AWS. Este documento diseña el modo sin nube y cómo se elige entre los dos. Amplía el [ADR 0001](adr/0001-portal-hosting.md).

## 1. La idea

Las solicitudes, sus reglas y sus pantallas son las mismas. Cambia dónde se guardan y quién hace cumplir las reglas.

| Pieza                   | Con AWS                           | Solo Azure DevOps                                      |
| ----------------------- | --------------------------------- | ------------------------------------------------------ |
| Pantallas               | Portal web                        | Hub dentro de Azure DevOps, con los mismos componentes |
| Reglas                  | `packages/core`                   | `packages/core`                                        |
| Solicitudes y políticas | DynamoDB                          | Archivos JSON en el repositorio `shiftguard-config`    |
| Quién las hace cumplir  | El API                            | Las políticas de rama, y la tarea al escanear          |
| Aprobar                 | Botón del portal                  | Aprobar un pull request, desde el hub o desde Repos    |
| Auditoría               | Tabla y copia protegida en S3     | Historial de Git, votos y comentarios del pull request |
| Avisos                  | Pendientes (4c)                   | Los correos que Azure DevOps ya envía                  |
| Costo                   | Pago por uso, unos dólares al mes | Sin nube; ver licencias en la sección 6                |

El ADR 0001 descartó un hub sin backend porque sus reglas correrían en el navegador. **Aquí no es así: las reglas las aplica el servidor de Azure DevOps**, porque nada entra en `main` sin cumplir las políticas de rama.

## 2. Repositorio de configuración

```text
shiftguard-config/
├─ shiftguard.json            # modo, grupos de aprobadores y versión del formato
├─ policies/default.json      # umbral, herramientas y duraciones de la organización
└─ requests/
   ├─ one-approval/EXC-2026-0041.json
   └─ two-approvals/EXC-2026-0042.json
```

Un archivo por solicitud evita conflictos entre personas. La carpeta decide quién debe aprobar. Más adelante, el mismo repositorio guarda las definiciones de repositorios nuevos ([REPOSITORY-STANDARD.md](REPOSITORY-STANDARD.md)).

### El pull request es la solicitud

| Estado en ShiftGuard | En Azure DevOps                                    |
| -------------------- | -------------------------------------------------- |
| Enviada              | Pull request abierto, con el JSON nuevo            |
| Cambios pedidos      | Voto "Waiting for author"                          |
| Aprobada             | Pull request completado: el archivo está en `main` |
| Rechazada o retirada | Pull request abandonado, con su comentario         |
| Revocada             | Otro pull request que quita el archivo             |
| Por vencer o vencida | Se calcula con la fecha del archivo                |

Quien pide sigue viendo un formulario: el hub crea la rama, el archivo y el pull request con la identidad de esa persona. No hay PAT.

### Work items: seguimiento, no aprobación

Son opcionales. Sirven para el plan de corrección, con su responsable y su fecha, enlazado a la solicitud. **No sirven como prueba de aprobación:** las reglas de proceso no pueden exigir que quien aprueba sea distinto de quien pide, y hay permisos para saltárselas.

## 3. Cómo se hace cumplir

| Regla                             | Control                                                                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Nadie aprueba lo suyo             | Política de rama: el voto de quien crea el pull request, o de quien hizo el último push, no cuenta                  |
| Aprueba quien tiene autoridad     | Revisor obligatorio por carpeta: seguridad en todas, y dueño del riesgo en `two-approvals/`                         |
| Dos personas distintas            | Los dos grupos no pueden compartir miembros, y la tarea cuenta personas distintas al escanear                       |
| Lo aprobado es lo que se leyó     | Un push nuevo borra los votos                                                                                       |
| La severidad declarada es la real | La tarea la compara con el hallazgo: si es más alta, exige lo que pide esa severidad y, si no se cumple, no suprime |
| Nadie escribe directo en `main`   | Pull request obligatorio; nadie recibe permiso para saltarse políticas ni forzar un push                            |

**La última palabra la tiene la tarea.** En cada escaneo lee `main`, vuelve a validar formato, alcance, fecha y aprobadores del pull request, y ante cualquier duda **no suprime**. No depende solo de una validación del pull request, porque su autor podría cambiar ese YAML.

El hub incluye un asistente que crea estas políticas y una revisión que avisa si alguien las cambió.

## 4. Cómo se elige

Se elige una vez por proyecto, en el asistente del hub, y queda en `shiftguard.json`. La tarea lo recibe en una entrada:

```yaml
- task: ShiftGuard@1
  inputs:
    governance: azure-devops # file (hoy, por defecto) | azure-devops | aws
```

- `file`: excepciones en el `shiftguard.yml` de cada repositorio, como hoy. Quien ya usa ShiftGuard no nota ningún cambio.
- **Nunca los dos a la vez:** habría dos verdades.
- **Se puede cambiar después.** Las solicitudes usan el mismo formato, así que pasar de uno a otro es exportar e importar. Lo importado conserva quién aprobó y cuándo.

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

## 7. Lo que hay que probar antes

La documentación oficial no lo aclara, así que el primer paso es probarlo en una organización de pruebas:

1. Si un solo voto cumple dos grupos cuando alguien está en ambos.
2. Si la tarea puede leer el repositorio de configuración con el token del build, con y sin `uses`.
3. Si se puede crear la rama y el archivo en una sola llamada, y qué error da si alguien se adelantó.

## 8. Orden propuesto

| Paso | Qué incluye                                                                                    |
| ---- | ---------------------------------------------------------------------------------------------- |
| 1    | Las tres pruebas anteriores                                                                    |
| 2    | La tarea lee y verifica excepciones: de `shiftguard-config` o del registro de AWS              |
| 3    | Extensión de gobierno: asistente, solicitudes, bandeja y auditoría, con las pantallas de la 4b |
| 4    | Cambio de un modo a otro: exportar e importar                                                  |

El paso 2 completa también el modo AWS, donde hoy la tarea no comprueba las excepciones contra el registro.

## Fuentes

- [Políticas de rama](https://learn.microsoft.com/azure/devops/repos/git/branch-policies)
- [Permisos de una extensión](https://learn.microsoft.com/azure/devops/extend/develop/manifest)
- [Token de los pipelines](https://learn.microsoft.com/azure/devops/pipelines/process/access-tokens)
- [Acceso Stakeholder](https://learn.microsoft.com/azure/devops/organizations/security/stakeholder-access)
- [Reglas de work items](https://learn.microsoft.com/azure/devops/organizations/settings/work/rule-reference)
- [Auditoría de la organización](https://learn.microsoft.com/azure/devops/organizations/audit/azure-devops-auditing)
