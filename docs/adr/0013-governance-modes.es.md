# ADR 0013: Gobierno con AWS o solo con Azure DevOps

[English](0013-governance-modes.md) · **Español**

- Estado: **aceptado** (2026-12-25)
- Amplía: [ADR 0001](0001-portal-hosting.es.md) y [ADR 0012](0012-request-engine.es.md)
- Lo cambia el [ADR 0015](0015-central-exceptions.es.md): el modo `file` ya no existe
- Guía de uso: [GOVERNANCE-MODES.es.md](../GOVERNANCE-MODES.es.md)

## Contexto

No todas las organizaciones pueden crear recursos en la nube. Además, hasta la versión 1.5 la tarea aplicaba cualquier excepción escrita en `shiftguard.yml`, sin comprobar si alguien la había aprobado.

## Decisión

1. **La tarea tiene una entrada `governance`:** `file` (por defecto, como siempre), `azure-devops` o `aws`. Con las dos últimas, las excepciones de `shiftguard.yml` no se aplican: habría dos verdades.
2. **La tarea decide con hechos que nadie puede escribir a mano.** En Azure DevOps, los votos del pull request que trajo cada archivo, y el equipo por el que Azure DevOps contó cada voto. En AWS, lo que publica una Lambda a partir del registro de auditoría.
3. **La severidad es la del escaneo**, no la que declara la solicitud. Con ella se calcula cuántas aprobaciones hacen falta.
4. **Ante la duda, no se suprime.** Un archivo que no se puede comprobar deja el hallazgo activo y el motivo en el log. Si el registro entero no se puede leer, el paso falla: de ahí sale también el umbral mínimo del proyecto.
5. **Con registro, `shiftguard.yml` solo endurece el gate.** Excluir una carpeta o bajar una severidad desde el propio repositorio sería una excepción sin aprobar. Trivy y Checkov tampoco leen su configuración del repositorio (`.trivyignore`, `trivy.yaml`, `.checkov.yaml`), igual que ya ocurría con Gitleaks y Opengrep. En modo `file` las siguen leyendo, como hasta ahora. En todos los modos, las reglas de Opengrep del repositorio se ejecutan aparte: ninguna puede reemplazar a una incluida usando su mismo identificador.
6. **Los archivos del registro solo se agregan.** Revocar agrega otro archivo. La tarea rechaza una solicitud con más de un commit, así que nadie puede cambiarla después de aprobada.
   También rechaza la que llegó junto con otros archivos o en la rama de otra solicitud, y la que describe una regla o un archivo distintos de los del hallazgo: quien aprobó pudo no saber qué aprobaba.
7. **El número lo reserva el nombre de la rama**, porque Azure DevOps no permite crear dos iguales.
8. **Las aprobaciones no se trasladan entre modos.** Al importar, cada excepción se vuelve a pedir en el destino: quien pueda escribir el archivo exportado podría inventar aprobaciones.
9. **La extensión de gobierno va aparte**, porque necesita `vso.code_write`.

## Lo que un pipeline todavía puede hacer

El YAML lo controla el equipo del repositorio: puede volver a poner `governance: file` o quitar la tarea. El reporte dice qué modo se usó y la extensión de gobierno señala los pipelines que no usan el registro. Para impedirlo, hay que exigir una plantilla con el check _Required template_ de Azure DevOps.

## Consecuencias

- Un administrador del proyecto puede cambiar las políticas de rama. En cada solicitud, la tarea detecta un pull request completado sin cumplirlas o un cambio directo. No detecta una política relajada antes de aprobar, ni un cambio directo en `shiftguard.json` o en `revocations/`: por eso nadie debe tener permiso para saltarse políticas en ese repositorio. Con AWS, la copia protegida queda fuera de su alcance.
- Quitar un archivo de `revocations/` devuelve la vigencia a una excepción ya aprobada, si no ha vencido. Requiere la aprobación de seguridad.
- El historial que muestra la extensión sale de los comentarios del pull request y es informativo. Lo que decide son los votos.
- Gitleaks oculta el secreto, así que su huella depende de la regla, el archivo y la línea. Un falso positivo aprobado cubriría otro secreto escrito en esa misma línea.
- El comportamiento de Azure DevOps descrito en la [sección 7 de la guía](../GOVERNANCE-MODES.es.md#7-lo-que-hay-que-comprobar-en-una-organización-real) está tomado de su documentación y falta comprobarlo en una organización real.
