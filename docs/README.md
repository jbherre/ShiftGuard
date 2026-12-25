# Documentación de ShiftGuard

¿Primera vez aquí? Empieza por el [README](../README.es.md) ([English](../README.md)).

| Quiero…                                              | Documento                                                            |
| ---------------------------------------------------- | -------------------------------------------------------------------- |
| Instalar la tarea y configurar `shiftguard.yml`      | [README](../README.es.md#instalación)                                |
| Usar el portal web                                   | [PORTAL.md](PORTAL.md)                                               |
| Enviar los hallazgos a AWS                           | [AWS.md](AWS.md)                                                     |
| Saber qué servicios de AWS usa, costo y capacidad    | [AWS.md](AWS.md#servicios-que-usa)                                   |
| Entender cómo funciona por dentro                    | [ARCHITECTURE.md](ARCHITECTURE.md)                                   |
| Pedir o aprobar una excepción                        | [security/exception-management.md](security/exception-management.md) |
| Ver las amenazas y sus controles                     | [security/threat-model.md](security/threat-model.md)                 |
| Ver las tecnologías y por qué                        | [TECH-STACK.md](TECH-STACK.md)                                       |
| Conocer el plan y lo que falta                       | [PLAN.md](PLAN.md)                                                   |
| Entender las métricas                                | [METRICS.md](METRICS.md)                                             |
| Leer lo planeado para la Fase 5                      | [POSTURE.md](POSTURE.md), [PROVISIONING.md](PROVISIONING.md)         |
| Conocer el estándar de ramas, nombres y autoservicio | [REPOSITORY-STANDARD.md](REPOSITORY-STANDARD.md)                     |
| Elegir entre AWS y solo Azure DevOps                 | [GOVERNANCE-MODES.md](GOVERNANCE-MODES.md)                           |

## Decisiones técnicas

| ADR                                               | Decisión                                        |
| ------------------------------------------------- | ----------------------------------------------- |
| [0001](adr/0001-portal-hosting.md)                | El portal vive en AWS                           |
| [0002](adr/0002-portal-frontend-stack.md)         | React y Vite como sitio estático                |
| [0003](adr/0003-node-runtime.md)                  | Versión de Node                                 |
| [0004](adr/0004-ado-posture-management.md)        | Postura de Azure DevOps                         |
| [0005](adr/0005-provisioning-gitops-terraform.md) | Creación de repos y pipelines con Terraform     |
| [0006](adr/0006-code-analysis-engine.md)          | Motor de análisis de código                     |
| [0007](adr/0007-scanner-update-bot.md)            | Bot que actualiza los escáneres                 |
| [0008](adr/0008-hub-build-execute-scope.md)       | Permiso del hub                                 |
| [0009](adr/0009-aws-ingest.md)                    | Ingesta en AWS                                  |
| [0010](adr/0010-portal-identity-and-api.md)       | Identidad y API del portal                      |
| [0011](adr/0011-shared-interface.md)              | Una sola interfaz para el portal y la extensión |
| [0012](adr/0012-request-engine.md)                | Motor de solicitudes, excepciones y auditoría   |
| [0013](adr/0013-governance-modes.md)              | Gobierno con AWS o solo con Azure DevOps        |
| [0014](adr/0014-one-section-in-azure-devops.md)   | Una sola sección en Azure DevOps                |
