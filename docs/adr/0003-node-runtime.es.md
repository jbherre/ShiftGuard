# ADR 0003 — Versión de Node.js

[English](0003-node-runtime.md) · **Español**

- Estado: **aceptado** (2026-12-21)

## Contexto

El requisito inicial decía "Node 20", pero Node 20 llegó a fin de vida en abril de 2026: ya no recibe parches de seguridad. Usar un runtime sin soporte en una herramienta de seguridad sería contradictorio.

Azure Pipelines (`azure-pipelines-task-lib` 5.x) admite los handlers `Node16`, `Node20_1` y `Node24`. El agente elige el handler más nuevo que soporte de los que declara la tarea.

## Decisión

- **Tarea:** `task.json` declara `Node24` como handler principal y `Node20_1` como respaldo, para agentes self-hosted que todavía no tengan Node 24. El código se compila a ES2022, que funciona en ambos.
- **Desarrollo y CI:** Node 24 LTS (`.nvmrc`). Se acepta Node ≥ 22.12 para trabajar en local, que es el mínimo de Vitest y ESLint actuales.
- **Lambdas (Fase 3):** runtime `nodejs24.x`.

## Consecuencias

- Las pruebas en CI corren en Node 24; una prueba de humo valida además el bundle en Node 20 mientras el respaldo exista.
- Cuando Azure Pipelines retire `Node20_1`, se elimina el respaldo sin cambiar código.
