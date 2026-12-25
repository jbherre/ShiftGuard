# ADR 0006: Motor de análisis de código (SAST): Opengrep

[English](0006-code-analysis-engine.md) · **Español**

- Estado: **aceptado** (2026-12-21)
- Contexto: Fase 2 pide "Semgrep" para análisis de código.

## Contexto

- **Semgrep CE** dejó de publicar binarios en GitHub: se instala con `pip` (Python en el agente) o Docker. No encaja con el patrón de ShiftGuard (binario fijo, SHA-256, caché del agente) y agrega una cadena de dependencias de Python.
- Las reglas oficiales (`semgrep/semgrep-rules`) usan la _Semgrep Rules License v1.0_, que no es open source: permite uso interno, pero no redistribuirlas dentro de un producto.
- **Opengrep** es un fork de Semgrep CE (LGPL-2.1), mantenido por varias empresas, con binarios por plataforma en GitHub firmados con Sigstore (`.sig` + `.cert`), y compatible con la sintaxis de reglas y la salida SARIF de Semgrep.

## Decisión

1. Usar **Opengrep** como motor SAST, con versión fija y SHA-256 en `tools.lock.json`, como Trivy, Checkov y Gitleaks. Se ejecuta como proceso aparte (sin enlazarlo), así que la LGPL no afecta la licencia MIT de ShiftGuard.
2. Reglas:
   - **Paquete propio de ShiftGuard** (MIT), enfocado en OWASP Top 10, empaquetado y fijado dentro de la tarea.
   - Reglas del usuario desde `shiftguard.yml` (rutas dentro del repo).
   - `semgrep-rules` solo como opción que el usuario activa: se descarga en su agente desde un commit fijo y verificado; ShiftGuard nunca la empaqueta.
3. Sin telemetría ni descarga de reglas por defecto.

## Consecuencias

- Mismo modelo de cadena de suministro para todos los escáneres; sin Python en el agente.
- El paquete propio cubre menos que el registro de Semgrep; se compensa con reglas del usuario y la opción `semgrep-rules`.
- Si Opengrep dejara de mantenerse, el cambio a Semgrep CE afecta solo al instalador: las reglas y el SARIF son compatibles.
