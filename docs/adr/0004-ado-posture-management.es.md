# ADR 0004 — Ampliar ShiftGuard a gestión de postura de Azure DevOps

[English](0004-ado-posture-management.md) · **Español**

- Estado: **aceptado** (2026-12-21)

## Contexto

El dueño del producto quiere que ShiftGuard sea "DevSecOps en Azure DevOps como tal": además de escanear código, debe verificar que la configuración de Azure DevOps (organización, repos, pipelines, conexiones, permisos) cumpla reglas, y permitir definirlas y gestionarlas desde la plataforma.

## Decisión propuesta

1. **Nuevo módulo "ShiftGuard Posture"** (Fase 5), descrito en [POSTURE.es.md](../POSTURE.es.md), que reutiliza el modelo de hallazgos, severidad, excepciones, auditoría y portal ya diseñados.
2. **Políticas como código:** las reglas viven en un repositorio y el portal las edita mediante PRs. Un nivel inferior puede endurecer reglas pero no relajarlas; relajar es una excepción con aprobación.
3. **Solo lectura por defecto:** el recolector usa una identidad de auditor sin secretos (federación AWS → Entra ID). La remediación usa otra identidad, está desactivada por defecto y siempre sigue el ciclo _plan → aprobación → aplicar_.
4. **Adelantar a la Fase 2** el escaneo de seguridad de los YAML de pipelines y la plantilla obligatoria (`extends` + check _Required template_), porque no necesitan backend.

## Alternativas consideradas

- **Hacer la postura desde la tarea del pipeline:** se descartó porque el token del pipeline no debe tener permisos de organización y la evaluación tiene que ser continua, no solo cuando corre un build.
- **Usar Microsoft Defender for Cloud (DevOps security):** es una buena opción comercial, pero tiene costo por recurso, ofrece poca personalización de reglas y no integra el flujo de excepciones de ShiftGuard. ShiftGuard puede complementarlo.
- **Remediación automática sin aprobación:** se descartó porque una herramienta que puede cambiar permisos de toda la organización sin control humano es un riesgo mayor que el que resuelve.

## Consecuencias

- Hay que verificar en un _spike_ qué permisos mínimos necesita el recolector. Algunas configuraciones de organización pueden requerir permisos elevados o APIs poco documentadas.
- La superficie de ataque crece: es la parte más sensible de ShiftGuard y tiene su propio bloque en el modelo de amenazas.
- El valor de portafolio sube mucho: cubre la seguridad de la cadena de suministro (CIS SSC, OWASP CI/CD Top 10, SLSA), no solo el escaneo de código.
