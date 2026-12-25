# ADR 0015: Excepciones solo en un registro central

[English](0015-central-exceptions.md) · **Español**

- Estado: **aceptado** (2026-12-25)
- Cambia: [ADR 0013](0013-governance-modes.es.md), que mantenía `file` como modo por defecto

## Contexto

Por defecto, la tarea aplicaba las excepciones escritas en el `shiftguard.yml` de cada repositorio. Quien escribe el código también puede escribir ese archivo, así que podía aprobar sus propias excepciones, dejar carpetas fuera o bajar una severidad. Protegerlo dependía de que cada repositorio tuviera las políticas de rama correctas.

## Decisión

1. **El modo `file` desaparece.** La entrada `governance` acepta `none` (por defecto), `azure-devops` y `aws`.
2. **`shiftguard.yml` solo puede hacer el gate más estricto, siempre.** Antes, eso solo ocurría con un registro.
3. **Sin registro, no se aplica ninguna excepción.** Lo seguro es bloquear.
4. **Un archivo antiguo no rompe el pipeline.** Lo que no se aplica se ignora con un aviso, y `governance: file` funciona como `none`.
5. **El portal ya no da un texto para pegar.** Una excepción aprobada se aplica sola en el siguiente escaneo.

## Alternativas

- **Mantener `file` y exigir políticas de rama.** ShiftGuard no puede comprobarlas en cada repositorio, y un administrador del repositorio puede cambiarlas.
- **Fallar cuando no hay registro.** Obligaría a todos a montar uno antes del primer escaneo.

## Consecuencias

- Los repositorios con `exceptions` o `exclude` en su archivo volverán a ver esos hallazgos. Hay que pedir las excepciones en el registro, y las carpetas van en `shiftguard.json`, para todo el proyecto.
- Con `none` o `aws` no hay dónde excluir carpetas.
- **El pipeline sigue siendo un archivo del repositorio.** Quien lo edite puede quitar la tarea o poner `failOnSeverity: none`. Lo impide el check _Required template_ de Azure DevOps.
- El escaneo del propio ShiftGuard elige sus archivos en `scripts/scan-self.mjs`, y ahora hace fallar el CI cuando el gate falla.
