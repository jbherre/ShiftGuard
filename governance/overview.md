# ShiftGuard Governance

**English** · [Español](#en-español)

Security exceptions with approvals, inside Azure DevOps and without any cloud account.

- **Request** an exception from a finding of the latest ShiftGuard report.
- **Approve** it with the teams you choose: one for security and one that accepts the risk.
- **Audit** who asked, who voted and when.
- **Set up** in a minute: choose two teams and the extension creates the branch policies.

## How it works

Each request is a JSON file in a pull request to the repository `shiftguard-config` of your project.
Everything is done with the account of the person who uses it. The branch policies of Azure Repos
and the ShiftGuard task enforce the approvals, not this page: on every scan the task reads who
approved each exception and ignores the ones without the approvals they need.

## To start

It needs the **ShiftGuard** extension, 1.7 or later: both share one section in the menu of the project.

1. Create an empty repository named `shiftguard-config` in your project.
2. Open **ShiftGuard > Setup** in the menu of the project and choose the two teams.
3. In your pipelines, use the ShiftGuard task with `governance: azure-devops`.

## Permissions it asks for

| Scope            | What for                                            |
| ---------------- | --------------------------------------------------- |
| `vso.build`      | Read the ShiftGuard reports of the pipelines        |
| `vso.code_write` | Pull requests, votes and policies of the repository |
| `vso.project`    | Read the teams and who is in them                   |

The extension sends nothing outside your organization and stores no tokens. It never deletes or
changes a branch policy: it only adds the ones that are missing.

---

## En español

Excepciones de seguridad con aprobaciones, dentro de Azure DevOps y sin cuenta en la nube.

- **Solicita** una excepción desde un hallazgo del último reporte de ShiftGuard.
- **Aprueba** con los equipos que elijas: uno de seguridad y otro que acepta el riesgo.
- **Audita** quién pidió, quién votó y cuándo.
- **Configura** en un minuto: eliges dos equipos y la extensión crea las políticas de rama.

### Cómo funciona

Cada solicitud es un archivo JSON en un pull request al repositorio `shiftguard-config` de tu
proyecto. Todo se hace con la cuenta de quien la usa. Las aprobaciones las hacen cumplir las
políticas de rama de Azure Repos y la tarea de ShiftGuard, no esta página: en cada escaneo, la tarea
lee quién aprobó cada excepción e ignora las que no tienen las aprobaciones necesarias.

### Para empezar

Necesita la extensión **ShiftGuard** 1.7 o posterior: las dos comparten una sección en el menú del
proyecto.

1. Crea un repositorio vacío llamado `shiftguard-config` en tu proyecto.
2. Abre **ShiftGuard > Setup** en el menú del proyecto y elige los dos equipos.
3. En tus pipelines, usa la tarea de ShiftGuard con `governance: azure-devops`.

### Permisos que pide

| Permiso          | Para qué                                         |
| ---------------- | ------------------------------------------------ |
| `vso.build`      | Leer los reportes de ShiftGuard de los pipelines |
| `vso.code_write` | Pull requests, votos y políticas del repositorio |
| `vso.project`    | Leer los equipos y quién está en ellos           |

La extensión no envía nada fuera de tu organización y no guarda tokens. Nunca borra ni cambia una
política de rama: solo agrega las que faltan.
