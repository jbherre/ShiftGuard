# ADR 0008: Hub del proyecto y scope `vso.build_execute`

[English](0008-hub-build-execute-scope.md) · **Español**

- Estado: **aceptado** (2026-12-21)

## Contexto

La Fase 2 pide un hub del proyecto con tendencias y un botón "Escanear ahora" que encole el pipeline sin PAT. Hasta la 1.3.x la extensión solo pedía `vso.build` (lectura). El modelo de amenazas (T08) exige un ADR por cada permiso nuevo.

## Decisión

1. **Hub sin backend** (`ms.vss-web.hub` en _Pipelines_). Lee los adjuntos `shiftguard-report` de los builds completados recientes del proyecto con la sesión del usuario que lo abre. Excluye validaciones de PR (su gate puede ser `new` y no representan la rama).
2. **Límites:** 60 días, 30 pipelines, 10 builds por pipeline, 6 peticiones en paralelo. Primero se lee el último build de cada pipeline; si no trae reporte, ese pipeline no genera más peticiones.
3. **Validación:** cada reporte pasa por el mismo esquema zod y límite de tamaño de la pestaña; solo se enlazan URLs `https`.
4. **Scope `vso.build_execute`** (incluye `vso.build`) para "Escanear ahora", que encola la definición en su rama por defecto, sin parámetros ni variables, tras una confirmación explícita.

## Alternativas

| Opción                                                  | Por qué no                                                       |
| ------------------------------------------------------- | ---------------------------------------------------------------- |
| Solo lectura con enlace a la página nativa de ejecución | No cumple el criterio de aceptación de la Fase 2                 |
| Encolar desde un backend con una identidad de servicio  | Requiere backend y una credencial con más alcance que el usuario |

## Consecuencias

- El token del SDK es el del usuario: solo puede encolar si ya tiene _Queue builds_ en ese pipeline. No crea privilegios nuevos; Azure DevOps aplica sus permisos y las aprobaciones/checks del pipeline.
- Al cambiar los scopes, un administrador de cada organización debe **aprobar la actualización** de la extensión; hasta entonces sigue en la versión anterior.
- El hub muestra solo lo que el usuario puede ver: no sirve como vista centralizada para quien no tiene acceso a todos los pipelines (eso es el portal, Fase 4).
