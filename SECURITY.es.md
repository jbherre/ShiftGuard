# Política de seguridad

[English](SECURITY.md) · **Español**

ShiftGuard es una herramienta de seguridad, así que le exigimos un nivel alto. Gracias por ayudar a que ella y sus usuarios sigan seguros.

## Versiones con soporte

| Versión                                 | Con soporte |
| --------------------------------------- | ----------- |
| última versión menor de la mayor actual | ✅          |
| versiones anteriores                    | ❌          |

## Cómo reportar una vulnerabilidad

**No abras un issue público para problemas de seguridad.**

Repórtalos en privado a través de GitHub: **[Reportar una vulnerabilidad](https://github.com/jbherre/ShiftGuard/security/advisories/new)**
(reporte privado de vulnerabilidades de GitHub). Incluye:

- Componente afectado (tarea de pipeline, interfaz de Azure DevOps, portal, API, infraestructura).
- Versión o commit.
- Pasos para reproducirlo o prueba de concepto.
- El impacto tal como lo entiendes.

## Qué esperar

| Paso                                    | Plazo objetivo                 |
| --------------------------------------- | ------------------------------ |
| Acuse de recibo                         | 3 días hábiles                 |
| Evaluación inicial y severidad (CVSS)   | 7 días hábiles                 |
| Corrección para crítica/alta            | 30 días                        |
| Aviso público y crédito (si lo quieres) | después de publicar el arreglo |

Seguimos la divulgación coordinada y te mantendremos informado durante todo el proceso.

## Alcance

Dentro del alcance: el código de este repositorio, la extensión de Azure DevOps publicada y el despliegue de referencia en AWS.
Fuera del alcance: vulnerabilidades que ShiftGuard encuentre **en** tu propio código, hallazgos en la carpeta `demo/`, vulnerable a propósito, y escáneres de terceros (repórtalos a sus proyectos: Trivy, Checkov, Gitleaks, Opengrep).

## Comprobar una versión

Cada release de GitHub tiene la extensión construida desde su etiqueta y su procedencia firmada:

```bash
gh attestation verify jcbherre.shiftguard-<version>.vsix --repo jbherre/ShiftGuard
```

## Diseño de seguridad

Todo archivo que ShiftGuard lee viene de un repositorio o de un escáner, así que no es de confianza.
Los analizadores tienen pruebas basadas en propiedades
([packages/core/test/fuzz.test.ts](packages/core/test/fuzz.test.ts)) que prueban miles de entradas
generadas en cada ejecución del CI.

Consulta [docs/PLAN.es.md](docs/PLAN.es.md#4-diseño-de-seguridad), [docs/ARCHITECTURE.es.md](docs/ARCHITECTURE.es.md)
y [docs/security/threat-model.es.md](docs/security/threat-model.es.md).
