# Diseño de ShiftGuard

[English](README.md) · **Español**

Prototipo navegable del portal, la pestaña del build y el hub. Usa los hallazgos del reporte de demo; las personas, fechas, tendencias y excepciones son de ejemplo. No se conecta a nada.

Para abrirlo: `python3 -m http.server 5180 --bind 127.0.0.1 --directory design` y luego <http://localhost:5180>.

## Idea

**La compuerta.** Hay un carril por pipeline o archivo, una celda por hallazgo y un poste para la política. Lo que queda a la izquierda detiene el build. Al marcar una corrección se vacían las celdas que cierra y se ve qué carril se abre. La misma pieza sale en el simulador, en la tendencia y al aprobar una excepción.

## Decisiones

| Tema | Decisión |
| --- | --- |
| Color | Petróleo y agua, tomados del escudo. Severidades validadas para daltonismo en claro y oscuro |
| Severidad | Color, forma, tamaño y texto; nunca solo color |
| Tipografía | Archivo (títulos anchos, tablas normales) y JetBrains Mono solo para rutas de archivo. Se sirven desde el propio portal |
| Azure DevOps | La pestaña y el hub heredan su letra, su azul y su tema |
| Estructura | Secciones separadas con espacio y líneas, sin tarjetas. Menú arriba en escritorio y abajo en móvil |
| Detalle | Panel lateral con enlace propio: se puede compartir y el botón Atrás funciona |
| Correcciones | Los hallazgos se agrupan por el cambio que los cierra, primero los que más builds desbloquean |
| Teclado | `⌘K` o `Ctrl K` busca en todo; `J` y `K` pasan al hallazgo siguiente o anterior |
| Movimiento | Solo cuando explica un cambio; vive en `motion.js`, sin librerías. Con movimiento reducido no corre ninguno |
| Login | El dibujo es fijo: una página pública no revela cifras |

## Movimiento

| Momento | Qué cuenta |
| --- | --- |
| Entrada al portal | Compuerta en vivo con datos inventados. Se puede pausar |
| Al abrir el resumen | Los hallazgos altos chocan con el poste y los demás lo cruzan |
| Al marcar una corrección | Los hallazgos se deshacen, el poste se abre y el titular cambia de número |
| Cambio de pantalla | El nombre del pipeline viaja de la lista a su página |
| Simulador | El poste y los hallazgos se mueven a su nuevo lugar |
| Escaneo en el hub | El botón dice en qué escáner va mientras una luz recorre la fila |
| Aprobación | La línea de pasos avanza hasta el siguiente aprobador |

La búsqueda con `⌘K` y el paso con `J` y `K` no se animan: se usan muchas veces seguidas.

## Plan de construcción

1. Paquete compartido con las variables, la compuerta, las severidades y los estados.
2. Portal 4a: entrada, resumen, pipelines, hallazgos y estados, en español e inglés.
3. Rediseño de la pestaña del build y del hub con las mismas piezas.
4. Pruebas de componentes, de navegador y de accesibilidad.
5. README nuevo con capturas y video de la interfaz final.
6. Excepciones y auditoría, en la Fase 4b.

## Lo que pide a la API

- `GET /api/overview`: agrupar por corrección para «Qué abre la compuerta».
- `GET /api/scans`: hallazgos que detuvieron el build en cada escaneo, para el historial.
- Plazo de cada hallazgo: `firstSeen` más el objetivo de [METRICS.es.md](../docs/METRICS.es.md).
- Versión corregida: proponer la más cercana por encima de la instalada, nunca una menor.
