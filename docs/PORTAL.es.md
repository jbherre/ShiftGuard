# Portal web

[English](PORTAL.md) · **Español**

Reúne los repositorios de todos los proyectos, con los pipelines que los escanean, y responde tres preguntas: qué está detenido, qué arreglo lo abre y qué está por vencer.

> **Estado:** desplegado en una cuenta de prueba. Para instalarlo en la tuya: [AWS.es.md](AWS.es.md#5-publicar-el-portal).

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
| Carril          | Un repositorio, con los pipelines que lo escanean                                       |
| Celda           | Un hallazgo; color y tamaño indican la severidad                                        |
| Poste           | La política: lo de la izquierda detiene el build, lo de la derecha pasa con advertencia |
| Poste en blanco | Algún pipeline del repositorio está detenido                                            |
| Poste en verde  | Todos sus pipelines pasan                                                               |

En **Qué abre la compuerta**, marca uno o varios arreglos. Se vacían las celdas que cierran y se ve qué repositorios se abrirían. Es una simulación: no cambia nada en tus repositorios.

Más abajo están la tendencia de 30 días, el tiempo medio de corrección y los hallazgos por vencer.

## Plazos

| Severidad | Días para corregir |
| --------- | -----------------: |
| Crítica   |                  7 |
| Alta      |                 30 |
| Media     |                 90 |
| Baja      |                180 |

## Repositorios

![Lista de repositorios con sus pipelines](images/portal-repositories.png)

Si dos pipelines encuentran el mismo problema en un repositorio, cuenta una sola vez. La excepción es la tendencia de 30 días, que suma los escaneos de cada pipeline.

### Un repositorio

![Un repositorio con sus arreglos y sus archivos vulnerables](images/portal-repository.png)

- **Código vulnerable:** los archivos con hallazgos, del peor al mejor. Elige uno para ver solo los suyos.
- **Ver el código:** abre el archivo en Azure Repos o GitHub, en la línea y el commit que se escanearon. Necesitas permiso para leer ese repositorio.
- El nombre del repositorio y los enlaces llegan con la extensión 1.6 o posterior. Antes de eso, cada pipeline aparece por separado.

## Un pipeline

![Un pipeline con sus arreglos y sus últimos escaneos](images/portal-pipeline.png)

Aquí cada carril es un arreglo. A la derecha está el estado de la compuerta y cuántos hallazgos detuvieron cada uno de los últimos escaneos.

## Hallazgos

![Panel de un hallazgo](images/portal-finding.png)

- Se agrupan por el cambio que los cierra. También se pueden ver sin agrupar.
- Los filtros y el hallazgo abierto quedan en la dirección: copia el enlace y otra persona con acceso verá lo mismo.
- El panel propone la actualización más pequeña que corrige el hallazgo y, aparte, la que cierra más hallazgos del mismo paquete.

## Excepciones

![Lista de excepciones](images/portal-requests.png)

Una excepción acepta el riesgo de **un** hallazgo hasta una fecha. No lo oculta: sigue visible y, al vencer, la política vuelve a aplicarse.

### Pedir una

![Formulario para pedir una excepción](images/portal-request-form.png)

1. Abre el hallazgo y pulsa **Solicitar una excepción**. Pueden hacerlo `Developer` y `SecurityApprover`.
2. Elige el motivo. Cada uno dice cuánto puede durar y quién decide.
3. Completa los campos y envía. Si la página se cierra antes, el texto se conserva en esa pestaña.

| Motivo               | Cuándo                               | Qué pide además                             |
| -------------------- | ------------------------------------ | ------------------------------------------- |
| Corrección pendiente | Es real y se va a corregir           | Responsable y ticket                        |
| Riesgo aceptado      | Es real y el negocio decide asumirlo | Lo anterior, más el impacto y los controles |
| Falso positivo       | El escáner se equivoca               | La evidencia                                |

Un secreto expuesto solo admite falso positivo: si es real, se cambia.

### Decidir

![Una excepción con sus aprobaciones](images/portal-request.png)

| Hallazgo                                                                                                 | Quién aprueba                          |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Bajo o medio                                                                                             | `SecurityApprover`                     |
| Alto, crítico, riesgo aceptado, con severidad cambiada por el repositorio, o desde la tercera renovación | `SecurityApprover` y luego `RiskOwner` |

- Nadie decide sobre lo que pidió, y las dos aprobaciones son de personas distintas. `Admin` no aprueba.
- Cada decisión lleva un comentario.
- Si la severidad cambió después de pedirla, no se puede aprobar: se piden cambios.
- Una excepción aprobada se puede revocar en cualquier momento.

### Aplicarla

La página de una excepción aprobada muestra el texto para `shiftguard.yml`. Llévalo al repositorio con un pull request: **hasta que se fusione, el build se sigue deteniendo**. Ese archivo debe tener un revisor obligatorio, porque con `governance: file` el pipeline no comprueba quién aprobó.

Con [`governance: aws`](AWS.es.md#aplicar-las-excepciones-aprobadas-en-el-portal) no hace falta copiar nada: el pipeline lee las excepciones aprobadas en el portal y comprueba sus aprobaciones.

## Auditoría

La ven `SecurityApprover`, `RiskOwner` y `Admin`. Muestra los últimos 200 cambios: quién, con qué rol, cuándo y por qué. En AWS queda además una copia que el portal no puede modificar ([AWS.es.md](AWS.es.md)).

## Administración

![Panel de administración](images/portal-admin.png)

Solo la ve el rol `Admin`. Permite elegir entre los datos reales y unos de ejemplo, para mostrar el portal sin enseñar los tuyos. El cambio afecta solo a tu sesión y un aviso lo recuerda en todas las páginas. También muestra qué pipelines envían reportes y cuándo llegó el último.

## Demo pública

`npm run build:demo -w @shiftguard/portal` crea un sitio estático con datos inventados, sin login ni servidor: <https://jbherre.github.io/ShiftGuard/>. Permite verlo como desarrollador, aprobador o dueño del riesgo, y seguir una excepción completa. Lo que se hace se pierde al recargar. El flujo [demo.yml](../.github/workflows/demo.yml) lo publica en GitHub Pages al fusionar en `main`, si Pages está activado en el repositorio con origen _GitHub Actions_.

## Teclado

| Tecla            | Acción                                    |
| ---------------- | ----------------------------------------- |
| `⌘ K` o `Ctrl K` | Buscar repositorios, hallazgos y páginas  |
| `J` / `K`        | Hallazgo siguiente / anterior en el panel |
| `Esc`            | Cerrar el panel o la búsqueda             |

## Accesibilidad

La severidad nunca depende solo del color, cada gráfico tiene su tabla y, si el sistema pide menos movimiento, no se anima nada. Las pruebas revisan cada página con axe (WCAG 2.2 AA) en claro y oscuro y en tres anchos.
