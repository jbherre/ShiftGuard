# ADR 0005 — Aprovisionamiento de Azure DevOps con GitOps y Terraform

[English](0005-provisioning-gitops-terraform.md) · **Español**

- Estado: **aceptado** (2026-12-21)
- Relacionado: [ADR 0004](0004-ado-posture-management.es.md), [PROVISIONING.es.md](../PROVISIONING.es.md)

## Contexto

El dueño del producto quiere crear repos, pipelines y permisos siguiendo un estándar, con las políticas aplicadas desde el inicio y detección de lo que no cumpla.

## Opciones

| Opción                                              | Pros                                                                                                                                                      | Contras                                                                                                                            |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **A. GitOps + Terraform (`microsoft/azuredevops`)** | Declarativo, revisable por PR, plan antes de aplicar, detección de desvíos con `terraform plan`, proveedor oficial, habilidad muy valorada en entrevistas | Requiere un repo de estado deseado y un pipeline de plataforma; no todas las configuraciones de organización están en el proveedor |
| B. Lambda que llama a la REST de ADO                | Control total, respuesta inmediata                                                                                                                        | Hay que reimplementar idempotencia, planes y desvíos; el backend necesitaría permisos de escritura sobre ADO                       |
| C. Plantillas de repos y scripts manuales           | Simple                                                                                                                                                    | No se gobierna, no detecta desvíos, no escala                                                                                      |

## Decisión propuesta

**A.** El portal solo abre PRs sobre el repo `ado-platform`, con la identidad del usuario. Un pipeline de plataforma con identidad federada (sin secretos) ejecuta `terraform plan` en el PR y `apply` tras la aprobación. Lo que el proveedor de Terraform no cubra se implementa como un recurso propio, documentado y con el mismo ciclo plan/aplicar.

## Consecuencias

- El backend de ShiftGuard nunca tiene permisos de escritura sobre Azure DevOps. Esto reduce mucho el impacto si alguien lo compromete.
- La remediación de postura (Fase 6) se implementa sobre el mismo mecanismo: un PR que restaura el estado deseado.
- Hace falta un _spike_ para confirmar la cobertura del proveedor en políticas de rama, checks de entornos, permisos de repos y adopción (`import`) de recursos existentes.
