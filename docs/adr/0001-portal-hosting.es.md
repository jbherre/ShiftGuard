# ADR 0001 — Dónde vive el portal de gobierno

[English](0001-portal-hosting.md) · **Español**

- Estado: **aceptado** (2026-12-21)
- Fecha: 2026-12-21

## Contexto

ShiftGuard necesita una interfaz para gestionar la postura de seguridad, las políticas y, sobre todo, un **flujo de excepciones con separación de funciones, vencimientos, revalidación diaria y auditoría inmutable** (ver [exception-management.es.md](../security/exception-management.es.md)).

La pregunta real no es "AWS o Azure DevOps" sino **dónde se hacen cumplir las reglas**. Una regla de seguridad solo vale si se aplica en un componente que el usuario no controla.

## Opciones

### A. Portal propio en AWS (SPA + BFF + DynamoDB)

UI web independiente, login con Entra ID, backend serverless que aplica todas las reglas.

### B. Solo hub dentro de Azure DevOps (sin backend)

UI como contribución de la extensión. Datos desde los adjuntos de builds y el _Extension Data Service_ de ADO.

### C. Hub en Azure DevOps + backend en AWS

UI dentro de ADO; la UI llama a una API en AWS autenticándose con el _app token_ de la extensión (`SDK.getAppToken()`), que el backend valida con el secreto/certificado de la extensión.

## Análisis

| Criterio                                                | A. Portal AWS                                   | B. Solo hub                                                                                                                                                      | C. Hub + backend                                               |
| ------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **Hacer cumplir separación de funciones**               | ✔ en el servidor                                | ✘ la lógica corre en el navegador; cualquier usuario puede llamar directamente a la REST del Extension Data Service con su propio token y saltarse los controles | ✔ en el servidor                                               |
| **Auditoría inmutable**                                 | ✔ IAM permite solo `PutItem`                    | ✘ los documentos del Extension Data Service los puede modificar cualquier usuario con la extensión                                                               | ✔                                                              |
| **Tareas programadas** (vencimientos, CISA KEV, avisos) | ✔ EventBridge                                   | ✘ solo corre código cuando alguien abre la página                                                                                                                | ✔                                                              |
| **Historial a largo plazo**                             | ✔ DynamoDB/S3                                   | ✘ depende de los adjuntos de builds, que se borran con la política de retención                                                                                  | ✔                                                              |
| **Vista entre varias organizaciones de ADO**            | ✔                                               | ✘ una organización                                                                                                                                               | Parcial (una UI por organización)                              |
| **Datos de nube** (Security Hub, Inspector/ECR)         | ✔                                               | ✘                                                                                                                                                                | ✔                                                              |
| **Usuarios sin ADO** (CISO, auditor, RiskOwner)         | ✔ solo Entra ID                                 | ✘ necesitan acceso a ADO                                                                                                                                         | ✘                                                              |
| **Secretos a custodiar**                                | Ninguno (federated credential) o un certificado | Ninguno                                                                                                                                                          | El secreto de firma de la extensión, compartido con el backend |
| **Superficie de ataque**                                | Mayor: login, API pública                       | Mínima                                                                                                                                                           | Media                                                          |
| **Esfuerzo y costo**                                    | Alto; 1–3 USD/mes                               | Bajo; 0 USD                                                                                                                                                      | Medio                                                          |
| **Valor de portafolio**                                 | Muy alto: AppSec + cloud + IAM                  | Medio                                                                                                                                                            | Alto                                                           |

## Decisión

**A, más un hub ligero dentro de ADO (B) para la vista rápida y "Escanear ahora"**:

- Las reglas del proceso de excepciones **solo se pueden hacer cumplir en un backend**: la opción B queda descartada para el gobierno.
- Entre A y C, A gana porque los aprobadores de riesgo (CISO, auditores) no necesariamente están en ADO, porque permite agregar varias organizaciones y porque no obliga a custodiar el secreto de firma de la extensión.
- El hub sigue existiendo porque es lo que obtiene cualquier usuario del Marketplace sin desplegar nada (modo Standalone).

## Consecuencias

- Hay que diseñar y defender autenticación, sesión y API (mitigado con el patrón BFF, ASVS L2 y pruebas de autorización).
- Aparece un costo pequeño en AWS, controlado con presupuesto y `terraform destroy`.
- Si en el futuro se quiere el portal dentro de ADO, la opción C es una evolución natural: el backend ya existe y solo cambia la forma de autenticar.
