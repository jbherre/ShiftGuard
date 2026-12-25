# ADR 0009: Ingesta en AWS con OIDC, S3, Lambda y Security Hub

[English](0009-aws-ingest.md) · **Español**

- Estado: **aceptado** (2026-12-21)

## Contexto

La Fase 3 lleva los hallazgos de cada pipeline a AWS Security Hub sin guardar llaves de AWS en Azure DevOps ni en el repositorio. También debe crearse y destruirse con Terraform en una cuenta de demostración de bajo costo.

## Decisión

1. **Identidad:** un proveedor OIDC de IAM para `vstoken.dev.azure.com/<GUID de la organización>` y un rol que solo puede asumir **una** service connection (`sub` exacto, sin comodines). El rol solo tiene `s3:PutObject` en `reports/<organización>/<proyecto>/` y `kms:GenerateDataKey` a través de S3.
2. **Subida:** un paso `AWSShellScript@1` de AWS Toolkit for Azure DevOps ejecuta `aws s3api put-object`. La tarea ShiftGuard no conoce AWS: solo publica la carpeta del reporte en `ShiftGuardReportDir`.
3. **Ingesta:** S3 invoca una Lambda que trata el reporte como entrada no confiable (mismo esquema zod y límite de tamaño que la pestaña), guarda el estado en DynamoDB e importa los hallazgos en formato ASFF.
4. **Estado al final:** DynamoDB se actualiza solo cuando Security Hub aceptó todo. Las transiciones (corregido, suprimido, reabierto) se calculan contra ese estado, así que un reintento las repite en vez de perderlas.
5. **Reportes que se ignoran:** los de pull requests comparados con su rama destino y los de builds anteriores al último procesado. Ambos archivarían hallazgos que siguen en la rama.
6. **Security Hub CSPM** se activa sin estándares por defecto, porque sus controles se cobran. Inspector queda apagado por defecto.
7. **Terraform 1.10 o superior**, con estado en S3 y bloqueo nativo. `allowed_account_ids` impide aplicar en otra cuenta. `apply` lo ejecuta el dueño de la cuenta, no la CI.

## Alternativas

| Opción                                               | Por qué no                                                                                                                                                                                           |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tarea `S3Upload@1` de AWS Toolkit                    | Llama a `HeadBucket` (exige `s3:ListBucket` sobre todo el bucket) y siempre envía una ACL, que un bucket con `BucketOwnerEnforced` rechaza salvo con `bucket-owner-full-control` y `s3:PutObjectAcl` |
| Que ShiftGuard pida el token OIDC y llame a STS      | Más código propio que maneja credenciales y el SDK de AWS dentro de la tarea                                                                                                                         |
| Enviar a Security Hub directamente desde el pipeline | El rol del pipeline podría escribir cualquier hallazgo de la cuenta, y no habría estado para detectar lo corregido                                                                                   |
| OpenTofu                                             | El usuario prefiere Terraform; el código no usa nada exclusivo de ninguno                                                                                                                            |

## Consecuencias

- El agente necesita AWS CLI v2 (los agentes de Microsoft la incluyen).
- Quien pueda usar la service connection puede subir reportes falsos **de su proyecto**; hay que limitarla a pipelines concretos (T34).
- El cruce con Inspector por digest de imagen queda pendiente: el demo no publica imágenes.
