# Portal web

Reúne los pipelines de todos los proyectos y responde tres preguntas: qué está detenido, qué arreglo lo abre y qué está por vencer.

> **Estado:** desplegado en una cuenta de prueba. Para instalarlo en la tuya: [AWS.md](AWS.md#5-publicar-el-portal).

## Verlo en tu computador

```bash
npm ci
npm run dev -w @shiftguard/portal
```

Abre <http://localhost:5174> y pulsa **Iniciar sesión**. No necesita AWS ni cuentas: responde el código real de la API sobre datos de ejemplo en memoria.

## Entrar

![Página de inicio de sesión](images/portal-login.png)

- Un administrador crea la cuenta y asigna el rol. No hay registro público.
- Se entra con contraseña y un código de una app de autenticación.
- La sesión se cierra a los 30 minutos sin uso o a las 4 horas.
- Una cuenta sin rol puede entrar, pero no ve nada.

## Resumen

![Resumen con un arreglo marcado](images/portal-overview-light.png)

| Elemento        | Significado                                                                             |
| --------------- | --------------------------------------------------------------------------------------- |
| Carril          | Un pipeline, con su último escaneo de la rama principal                                 |
| Celda           | Un hallazgo; color y tamaño indican la severidad                                        |
| Poste           | La política: lo de la izquierda detiene el build, lo de la derecha pasa con advertencia |
| Poste en blanco | El pipeline está detenido                                                               |
| Poste en verde  | El pipeline pasa                                                                        |

En **Qué abre la compuerta**, marca uno o varios arreglos. Se vacían las celdas que cierran y se ve qué pipelines se abrirían. Es una simulación: no cambia nada en tus repositorios.

Más abajo están la tendencia de 30 días, el tiempo medio de corrección y los hallazgos por vencer.

## Plazos

| Severidad | Días para corregir |
| --------- | -----------------: |
| Crítica   |                  7 |
| Alta      |                 30 |
| Media     |                 90 |
| Baja      |                180 |

## Un pipeline

![Un pipeline con sus arreglos y sus últimos escaneos](images/portal-pipeline.png)

Aquí cada carril es un arreglo. A la derecha está el estado de la compuerta y cuántos hallazgos detuvieron cada uno de los últimos escaneos.

## Hallazgos

![Panel de un hallazgo](images/portal-finding.png)

- Se agrupan por el cambio que los cierra. También se pueden ver sin agrupar.
- Los filtros y el hallazgo abierto quedan en la dirección: copia el enlace y otra persona con acceso verá lo mismo.
- El panel propone la actualización más pequeña que corrige el hallazgo y, aparte, la que cierra más hallazgos del mismo paquete.

## Teclado

| Tecla            | Acción                                    |
| ---------------- | ----------------------------------------- |
| `⌘ K` o `Ctrl K` | Buscar pipelines, hallazgos y páginas     |
| `J` / `K`        | Hallazgo siguiente / anterior en el panel |
| `Esc`            | Cerrar el panel o la búsqueda             |

## Accesibilidad

La severidad nunca depende solo del color, cada gráfico tiene su tabla y, si el sistema pide menos movimiento, no se anima nada. Las pruebas revisan cada página con axe (WCAG 2.2 AA) en claro y oscuro y en tres anchos.
