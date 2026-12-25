# ADR 0014: Una sola sección en Azure DevOps

[English](0014-one-section-in-azure-devops.md) · **Español**

- Estado: **aceptado** (2026-12-25)

## Contexto

ShiftGuard estaba repartido: el hub del proyecto en _Pipelines_, Governance en _Repos_ y una pestaña en cada build. Había que saber dónde buscar.

## Decisión

1. **Una sección "ShiftGuard" en el menú del proyecto** (`ms.vss-web.hub-group`), con Overview, Exceptions, Findings, Audit y Setup. La crea la extensión ShiftGuard.
2. **Siguen siendo dos extensiones.** Governance pide `vso.code_write`; quien solo quiere ver resultados no debe concederlo. Sus entradas apuntan a la sección de la otra, así que necesita que ShiftGuard esté instalada. El Marketplace no permite exigirlo en el manifiesto (_Unsupported requirement_): lo dice su página.
3. **El mismo menú dentro de cada vista,** porque la pantalla completa oculta el de Azure DevOps. Enlaza por dirección, así que no depende de cómo se armó el menú lateral.
4. **Pantalla completa por defecto,** con un botón para salir. El navegador recuerda a quien sale. La pestaña del build no la usa: comparte la página con las demás pestañas de la ejecución.

## Alternativas

| Opción                            | Por qué no                                                             |
| --------------------------------- | ---------------------------------------------------------------------- |
| Una sola extensión                | Pediría permiso de escritura en el código también a quien solo escanea |
| Un solo hub con todo dentro       | La misma razón: el hub usa los permisos de su extensión                |
| Preguntar qué extensiones existen | Requiere otro permiso solo para dibujar un menú                        |

## Consecuencias

- **Orden de publicación:** primero ShiftGuard, que trae la sección, y después Governance.
- Overview muestra las entradas de Governance cuando hay una señal de que se usa: un pipeline con `governance: azure-devops`, o haberla abierto antes en ese navegador.
- Los nombres del menú lateral están en inglés, porque el manifiesto no admite traducciones para los hubs. Dentro de las vistas se traducen.
- **Por comprobar en una organización real:** la documentación de Microsoft no dice si una extensión puede poner entradas en la sección de otra. Si no se puede, Governance vuelve a _Repos_ y el menú de las vistas sigue uniéndolas.
