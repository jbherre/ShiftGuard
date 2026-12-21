# ShiftGuard — Modelo de amenazas

- Versión: 0.1 (Fase 0)
- Metodología: STRIDE por elemento del diagrama de flujo de datos + priorización por riesgo (probabilidad × impacto).
- Revisión: al cerrar cada fase y ante cualquier cambio en fronteras de confianza, permisos o flujos de datos.

## 1. Alcance

Todo el sistema descrito en [ARCHITECTURE.md](../ARCHITECTURE.md): tarea de pipeline, UI dentro de Azure DevOps, backend en AWS, portal web y la cadena de suministro del propio proyecto. Cada amenaza indica en qué fase se implementa su control.

## 2. Activos

| ID  | Activo                                              | Por qué importa                                                       |
| --- | --------------------------------------------------- | --------------------------------------------------------------------- |
| A1  | Resultado del gate (pasa/falla)                     | Si se manipula, código vulnerable llega a producción                  |
| A2  | Hallazgos (SARIF, DynamoDB, Security Hub)           | Revelan dónde atacar a la organización                                |
| A3  | Registro de excepciones y auditoría                 | Es la evidencia de aceptación de riesgo; su integridad es crítica     |
| A4  | Binarios de escáneres en el agente                  | Corren con acceso al código y a los secretos del pipeline             |
| A5  | Credenciales temporales (OIDC, sesiones del portal) | Dan acceso a AWS y a ADO                                              |
| A6  | Paquete `.vsix` publicado                           | Se instala en organizaciones de terceros                              |
| A7  | Código fuente escaneado                             | Propiedad del cliente; nunca debe salir del agente salvo en hallazgos |

## 3. Diagrama de flujo de datos

```mermaid
flowchart LR
  subgraph TB1["Frontera 1 · Agente de build"]
    REPO[("Código + shiftguard.yml")]
    TASK["ShiftGuard@1"]
    BIN["Escáneres"]
  end
  subgraph TB2["Frontera 2 · Azure DevOps"]
    BUILD[("Build: adjuntos")]
    UI["Pestaña / Hub"]
  end
  subgraph TB3["Frontera 3 · AWS"]
    S3[("S3 reportes")]
    API["API Gateway + Lambdas"]
    DB[("DynamoDB")]
  end
  subgraph TB4["Frontera 4 · Internet"]
    GH["Releases de escáneres"]
    USER["Navegador"]
  end

  GH -- "DF1 binarios" --> TASK
  REPO -- "DF2 código y config" --> BIN
  BIN -- "DF3 SARIF" --> TASK
  TASK -- "DF4 SARIF + resultado" --> BUILD
  BUILD -- "DF5 SARIF" --> UI
  TASK -- "DF6 SARIF (OIDC)" --> S3
  TASK -- "DF7 consulta de excepciones (SigV4)" --> API
  USER -- "DF8 HTTPS + cookie" --> API
  API --> DB
```

## 4. Amenazas

Riesgo: **A**lto, **M**edio, **B**ajo (antes de controles).

| ID  | Elemento | STRIDE                           | Amenaza                                                                                                    | Riesgo | Control                                                                                                                                              | Fase  |
| --- | -------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| T01 | DF1      | Tampering                        | Binario de escáner reemplazado (release comprometido, MITM, caché envenenada)                              | A      | Versión fija + SHA-256 en `tools.lock.json`, verificación antes de ejecutar y al leer de caché; solo HTTPS                                           | 1     |
| T02 | TASK     | Elevation                        | Inyección de comandos vía inputs o `shiftguard.yml` (p. ej. nombre de herramienta `trivy; curl …`)         | A      | Lista blanca de herramientas; argumentos en arreglo con `ToolRunner`, sin shell; validación zod                                                      | 1     |
| T03 | TASK     | Tampering                        | `shiftguard.yml` malicioso: YAML con alias masivos (_billion laughs_), tags personalizados o tamaño enorme | M      | Librería `yaml` con esquema `core`, límite de alias y de tamaño; validación estricta                                                                 | 1     |
| T04 | DF3      | Tampering                        | SARIF con rutas `../../`, URIs `javascript:`, textos gigantes                                              | M      | Normalización y rechazo de rutas fuera del repo; límites de tamaño; solo URIs `https`                                                                | 1     |
| T05 | TASK     | Spoofing                         | Excepción escrita a mano en el YAML para saltar el gate                                                    | A      | Standalone: PR con revisores y CODEOWNERS. Connected: verificación contra el registro central                                                        | 1 / 3 |
| T06 | TASK     | Repudiation                      | Alguien desactiva el gate (`failOnSeverity: none`) sin dejar rastro                                        | M      | El modo y la política efectiva se registran en el log, en el resumen y en el SARIF; el portal alerta cuando un repo baja su política                 | 1 / 4 |
| T07 | UI       | Information disclosure / XSS     | Contenido del SARIF renderizado como HTML en la pestaña                                                    | A      | React con escape por defecto; prohibido `dangerouslySetInnerHTML` (lint); enlaces solo `https` hacia el repo                                         | 1     |
| T08 | UI       | Elevation                        | La extensión pide más permisos de los necesarios                                                           | M      | Solo `vso.build` en Fase 1; `vso.build_execute` desde la 1.4.0 ([ADR 0008](../adr/0008-hub-build-execute-scope.md)); cada permiso nuevo requiere ADR | 1     |
| T09 | DF6      | Spoofing                         | Credenciales de AWS robadas del pipeline                                                                   | A      | OIDC con credenciales de corta duración; rol restringido por `sub` y por prefijo de S3                                                               | 3     |
| T10 | API      | Elevation (BOLA/IDOR)            | Usuario lee o aprueba excepciones de otro proyecto                                                         | A      | Autorización por recurso en cada endpoint; pruebas automáticas por rol                                                                               | 4     |
| T11 | API      | Elevation                        | Usuario aprueba su propia excepción                                                                        | A      | Regla de separación de funciones en el servidor + pruebas                                                                                            | 4     |
| T12 | DF8      | Spoofing                         | Robo de sesión por XSS o CSRF                                                                              | A      | BFF sin tokens en el navegador; cookie `__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict`; token anti-CSRF; CSP estricta                             | 4     |
| T13 | DB       | Repudiation                      | Borrado o edición del historial de auditoría                                                               | A      | IAM solo `PutItem` en la tabla de auditoría; PITR; CloudTrail                                                                                        | 3 / 4 |
| T14 | API      | DoS / costo                      | Abuso de la API pública que dispara la factura                                                             | M      | Throttling, concurrencia reservada, límites de tamaño, alarma de presupuesto; WAF opcional                                                           | 3 / 4 |
| T15 | S3 / DB  | Information disclosure           | Hallazgos expuestos por un bucket público o mal cifrado                                                    | A      | Bloqueo de acceso público, KMS, política solo TLS, OAC                                                                                               | 3     |
| T16 | Repo     | Tampering (cadena de suministro) | Dependencia npm maliciosa (_typosquatting_, script de instalación)                                         | A      | `ignore-scripts=true`, lockfile, `npm ci`, versiones exactas, Dependabot con _cooldown_ de 7 días, revisión de dependencias nuevas                   | 0     |
| T17 | CI       | Tampering                        | GitHub Action comprometida o tag movido                                                                    | M      | Acciones fijadas por SHA; permisos mínimos del `GITHUB_TOKEN`; `persist-credentials: false`                                                          | 0     |
| T18 | A6       | Tampering                        | `.vsix` alterado entre el build y la publicación                                                           | M      | Build reproducible en CI, SBOM, firma y attestation de procedencia; publicación solo desde el pipeline con aprobación                                | 1 / 4 |
| T19 | A7       | Information disclosure           | La tarea envía código fuente a terceros                                                                    | M      | Solo se envían hallazgos (no código); el envío a AWS es opcional y va a la cuenta del propio cliente                                                 | 1 / 3 |
| T20 | Repo     | Information disclosure           | Un secreto se sube al repo de ShiftGuard                                                                   | M      | Secret scanning + push protection en GitHub; Gitleaks en el CI (Fase 2)                                                                              | 0 / 2 |

## 5. Supuestos

- El agente de build es efímero y de confianza para el pipeline que lo usa (Microsoft-hosted o self-hosted administrado).
- Azure DevOps y Entra ID aplican correctamente sus propios controles de identidad (MFA, acceso condicional).
- La cuenta de AWS tiene CloudTrail activo y acceso root protegido con MFA.

## 6. Riesgos aceptados

| Riesgo                                                                             | Por qué se acepta                                                                                  | Revisión     |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------ |
| Los escáneres de terceros pueden tener vulnerabilidades propias                    | Se mitiga fijando versiones y actualizando con Dependabot/Renovate; están fuera de nuestro control | Cada release |
| En modo Standalone, la integridad de las excepciones depende de la revisión de PRs | Es el límite de no tener backend; documentado y con recomendación de branch policies               | Fase 4       |

## 7. Amenazas añadidas en la Fase 1

| ID  | Elemento | STRIDE                             | Amenaza                                                                                                                                                                                                                                                                 | Riesgo | Control                                                                                                                                                                                                                                                                                                                                                                                                                         | Fase |
| --- | -------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| T21 | TASK     | Elevation                          | **Inyección de comandos de logging:** el escáner imprime texto del repo que contiene `##vso[task.setvariable …]` y el agente lo ejecuta                                                                                                                                 | A      | Toda la salida de los escáneres pasa por `SanitizingStream`, que neutraliza `##vso[` y `##[`                                                                                                                                                                                                                                                                                                                                    | 1    |
| T22 | TASK     | Information disclosure             | Un escáner de terceros lee variables o secretos del pipeline desde el entorno                                                                                                                                                                                           | M      | Los escáneres reciben un entorno mínimo (PATH, HOME, proxy, certificados, `TRIVY_*`, `CKV_*`)                                                                                                                                                                                                                                                                                                                                   | 1    |
| T23 | TASK     | Information disclosure             | Telemetría de los escáneres envía metadatos del pipeline a terceros                                                                                                                                                                                                     | B      | Trivy con `--disable-telemetry --skip-version-check`; Checkov con `--skip-download`                                                                                                                                                                                                                                                                                                                                             | 1    |
| T24 | TASK     | Tampering                          | Un _release_ de escáner sin binario o retirado rompe el pipeline                                                                                                                                                                                                        | B      | Versiones fijadas en `tools.lock.json`, actualizadas por PR; el fallo es cerrado (_fail-closed_) y explica la causa                                                                                                                                                                                                                                                                                                             | 1    |
| T25 | TASK     | Tampering                          | **TOCTOU:** en un agente self-hosted, el archivo de política o un SARIF se reemplaza (o se cambia por un symlink) entre la validación y la lectura                                                                                                                      | M      | `readTextFile` abre una sola vez con `O_NOFOLLOW`, valida tipo y tamaño sobre ese descriptor y limita los bytes leídos. Detectado por CodeQL en el PR #1                                                                                                                                                                                                                                                                        | 1    |
| T26 | TASK     | Tampering / Information disclosure | **Secretos:** un commit silencia su propio secreto con `.gitleaks.toml`, `.gitleaksignore` o `gitleaks:allow`; o el valor del secreto termina en el SARIF, el log o la pestaña                                                                                          | A      | Reglas de Gitleaks fijadas y empaquetadas (`--config`), ignorados del repo desactivados, `--redact=100`; las excepciones solo en `shiftguard.yml` y solo como falso positivo                                                                                                                                                                                                                                                    | 2    |
| T27 | TASK     | Elevation / Repudiation            | **Modo `auto`:** un repo esconde lo que debería escanearse (symlinks, rutas excluidas, árbol enorme) para que un escáner se salte en silencio                                                                                                                           | M      | El inventario no sigue symlinks ni cuenta rutas excluidas; con árbol demasiado grande o ilegible corren todos los escáneres; cada salto queda en el log y en el reporte con su motivo; una lista explícita en `tools` siempre corre                                                                                                                                                                                             | 2    |
| T28 | TASK     | Denial of service                  | Un escáner se cuelga (archivo patológico, red) y bloquea el agente hasta el timeout del job                                                                                                                                                                             | M      | Presupuesto de tiempo por escáner: se detiene con SIGKILL y la tarea falla cerrada                                                                                                                                                                                                                                                                                                                                              | 2    |
| T29 | TASK     | Tampering / Elevation              | **Análisis de código:** el repo silencia hallazgos con comentarios `nosem` o `.semgrepignore`, o hace que el escáner descargue reglas de internet (`SEMGREP_RULES`, `--config p/...`)                                                                                   | A      | `--disable-nosem` y `--x-ignore-semgrepignore-files`; paquete de reglas fijado dentro de la tarea; reglas del repo solo como rutas locales (prefijo `./`, verificadas con `realpath` dentro del repo); entorno del escáner sin `SEMGREP_*`                                                                                                                                                                                      | 2    |
| T30 | CI       | Tampering                          | **Actualización de escáneres:** un release comprometido o un binario cambiado llega a todos los agentes a través del bot de actualización                                                                                                                               | A      | Cuarentena de 3 a 14 días; firma Sigstore con identidad del workflow de release, checksums o digest; test de contrato; auto-merge solo sin señales raras; token de escritura ausente al ejecutar binarios nuevos; la extensión se publica aparte ([ADR 0007](../adr/0007-scanner-update-bot.md))                                                                                                                                | 2    |
| T31 | TASK     | Spoofing / Tampering / Elevation   | **Decoración de PRs:** el token del job se filtra o se usa contra otro host; alguien imita el comentario de ShiftGuard para que la tarea edite el suyo; texto de un escáner inyecta markdown o enlaces en el PR                                                         | M      | Token del job (sin PAT) marcado como secreto, solo hacia `System.CollectionUri` en https y sin seguir redirecciones; errores sin cuerpo de respuesta; la tarea solo edita hilos cuyo primer comentario es de su propia identidad; texto escapado y comentario acotado a 60 KB; la decoración es best effort y no cambia el gate                                                                                                 | 2    |
| T32 | TASK     | Tampering / Repudiation            | **PR que debilita sus propios controles:** el PR cambia `shiftguard.yml`, el YAML del pipeline (`failOnSeverity: none`, `gateOn: new`, quitar la tarea) o archivos de exclusión de escáneres; o se manipula la línea base para que hallazgos nuevos parezcan existentes | A      | Cambios materiales listados en el comentario como "necesitan revisión de seguridad"; la línea base sale solo de builds completados de la rama destino (que el autor del PR no controla) y del mismo pipeline, en el host de la organización; sin línea base, `new` bloquea todo (fail safe); `gateOn` por defecto `all`. Pendiente: tomar la política de la rama destino en PRs y exigir revisores para estos archivos (Fase 5) | 2    |
| T33 | UI       | Elevation / Tampering / DoS        | **Hub del proyecto:** el scope `vso.build_execute` se usa para encolar pipelines sin intención del usuario; un reporte adjunto manipulado inyecta contenido; el hub genera demasiadas peticiones                                                                        | M      | Token del SDK del propio usuario (solo encola si ya tiene _Queue builds_; aplican aprobaciones y checks del pipeline); encolar requiere confirmación explícita y no admite parámetros ni variables; reportes validados con el esquema zod y límite de tamaño, solo enlaces `https`, React escapa el texto; límites de días, pipelines, builds y concurrencia ([ADR 0008](../adr/0008-hub-build-execute-scope.md))               | 2    |

> **Verificado en Linux (Debian 12 y 13, x64):** con un `SYSTEM_ACCESSTOKEN` falso en el entorno, los escáneres no lo recibieron. El binario de Checkov 3.4.5 necesita glibc 2.38: la tarea lo comprueba antes de descargarlo y falla con un mensaje accionable (T24).
