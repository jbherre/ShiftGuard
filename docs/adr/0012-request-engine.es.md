# ADR 0012: Motor de solicitudes y excepciones

[English](0012-request-engine.md) · **Español**

- Estado: **aceptado** (2026-12-25)
- Ajusta: [ADR 0010](0010-portal-identity-and-api.es.md), punto 6
- El punto 7 lo cambia el [ADR 0015](0015-central-exceptions.es.md): el pipeline ya no aplica excepciones de `shiftguard.yml`
- Construye: el paso 1 de [REPOSITORY-STANDARD.es.md](../REPOSITORY-STANDARD.es.md)

## Contexto

Excepciones, repositorios nuevos y accesos siguen el mismo camino: alguien pide, otra persona decide y queda registro. La primera solicitud que se construye es la excepción, descrita en [exception-management.es.md](../security/exception-management.es.md).

## Decisión

1. **Las reglas están en `packages/core/src/requests`, sin base de datos ni red.** Quién aprueba, cuánto dura y qué cambio se permite son funciones puras. El API las aplica y el portal usa las mismas para explicar qué se va a pedir. Así, el almacén se puede cambiar sin reescribir las reglas.
2. **Los hechos los pone el servidor.** Quien pide envía el hallazgo, el motivo y la fecha. La severidad, el repositorio, el número y el solicitante salen de los reportes y de la sesión.
3. **Una excepción cubre un solo hallazgo**, por su huella, en un repositorio. El portal no acepta alcances más amplios.
4. **Se aprueba lo que se leyó.** Cada decisión lleva la versión que mostraba la página; si alguien la cambió antes, se rechaza. Si la severidad del hallazgo cambió después de pedirla, no se puede aprobar: vuelve al solicitante.
   Si el repositorio cambió la severidad con `severityOverrides`, el portal lo avisa y decide también el dueño del riesgo.
5. **El cambio y su registro se guardan juntos**, en una transacción. No hay decisión sin evento ni evento sin decisión.
6. **La auditoría se copia a S3 con Object Lock.** Una Lambda aparte lee cada cambio de la tabla y lo escribe en un bucket que el API no puede tocar. Si alguien altera un evento en la tabla, la alteración también queda copiada, junto al original.
7. **El pipeline aplica lo que está en `shiftguard.yml`.** Al aprobarse, el portal entrega el texto listo para llevarlo al repositorio con un pull request. Nombra roles y no personas, porque ese archivo puede ser público.

## Simplificaciones

- No se guardan borradores en el servidor, y no hay un paso para "tomar" una solicitud: la versión evita que dos personas decidan a la vez.
- "Por vencer" y "vencida" se calculan con la fecha al consultar. No dependen de una tarea programada.

## Lo que falta

- La tarea comprueba quién aprobó desde la versión 1.6, si se elige `governance: aws` o `azure-devops` ([ADR 0013](0013-governance-modes.es.md)). Con `file`, quien pueda fusionar cambios en `shiftguard.yml` puede escribir una excepción a mano, así que ese archivo debe tener revisor obligatorio.
- Avisos, revisión con CISA KEV y EPSS, y métricas llegan con la entrega 4c.

## Consecuencias

- Hacen falta al menos dos personas para aprobar un hallazgo `high` o `critical`, además de quien lo pide. `Admin` no puede pedir ni aprobar.
- Object Lock usa el modo _governance_: protege de errores y del API, pero un administrador de la cuenta de AWS con un permiso especial puede quitarlo. El modo _compliance_ no lo permite a nadie, y en una cuenta personal impediría borrar el bucket hasta que venza el plazo.
