# Documentación de ShiftGuard

[English](README.md) · **Español**

¿Primera vez aquí? Empieza por el [README](../README.es.md) ([English](../README.md)).

| Quiero…                                              | Documento                                                                  |
| ---------------------------------------------------- | -------------------------------------------------------------------------- |
| Instalar la tarea y configurar `shiftguard.yml`      | [README](../README.es.md#instalación)                                      |
| Usar el portal web                                   | [PORTAL.es.md](PORTAL.es.md)                                               |
| Enviar los hallazgos a AWS                           | [AWS.es.md](AWS.es.md)                                                     |
| Saber qué servicios de AWS usa, costo y capacidad    | [AWS.es.md](AWS.es.md#servicios-que-usa)                                   |
| Entender cómo funciona por dentro                    | [ARCHITECTURE.es.md](ARCHITECTURE.es.md)                                   |
| Pedir o aprobar una excepción                        | [security/exception-management.es.md](security/exception-management.es.md) |
| Ver las amenazas y sus controles                     | [security/threat-model.es.md](security/threat-model.es.md)                 |
| Ver las tecnologías y por qué                        | [TECH-STACK.es.md](TECH-STACK.es.md)                                       |
| Conocer el plan y lo que falta                       | [PLAN.es.md](PLAN.es.md)                                                   |
| Entender las métricas                                | [METRICS.es.md](METRICS.es.md)                                             |
| Leer lo planeado para la Fase 5                      | [POSTURE.es.md](POSTURE.es.md), [PROVISIONING.es.md](PROVISIONING.es.md)   |
| Conocer el estándar de ramas, nombres y autoservicio | [REPOSITORY-STANDARD.es.md](REPOSITORY-STANDARD.es.md)                     |
| Elegir entre AWS y solo Azure DevOps                 | [GOVERNANCE-MODES.es.md](GOVERNANCE-MODES.es.md)                           |

## Decisiones técnicas

| ADR                                                  | Decisión                                        |
| ---------------------------------------------------- | ----------------------------------------------- |
| [0001](adr/0001-portal-hosting.es.md)                | El portal vive en AWS                           |
| [0002](adr/0002-portal-frontend-stack.es.md)         | React y Vite como sitio estático                |
| [0003](adr/0003-node-runtime.es.md)                  | Versión de Node                                 |
| [0004](adr/0004-ado-posture-management.es.md)        | Postura de Azure DevOps                         |
| [0005](adr/0005-provisioning-gitops-terraform.es.md) | Creación de repos y pipelines con Terraform     |
| [0006](adr/0006-code-analysis-engine.es.md)          | Motor de análisis de código                     |
| [0007](adr/0007-scanner-update-bot.es.md)            | Bot que actualiza los escáneres                 |
| [0008](adr/0008-hub-build-execute-scope.es.md)       | Permiso del hub                                 |
| [0009](adr/0009-aws-ingest.es.md)                    | Ingesta en AWS                                  |
| [0010](adr/0010-portal-identity-and-api.es.md)       | Identidad y API del portal                      |
| [0011](adr/0011-shared-interface.es.md)              | Una sola interfaz para el portal y la extensión |
| [0012](adr/0012-request-engine.es.md)                | Motor de solicitudes, excepciones y auditoría   |
| [0013](adr/0013-governance-modes.es.md)              | Gobierno con AWS o solo con Azure DevOps        |
| [0014](adr/0014-one-section-in-azure-devops.es.md)   | Una sola sección en Azure DevOps                |
| [0015](adr/0015-central-exceptions.es.md)            | Excepciones solo en un registro central         |
