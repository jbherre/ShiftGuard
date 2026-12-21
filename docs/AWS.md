# Hallazgos en AWS Security Hub

Opcional. Cada build de la rama principal sube su reporte a S3 con credenciales temporales (OIDC); una Lambda lo valida, guarda el estado en DynamoDB e importa los hallazgos en Security Hub. Decisiones: [ADR 0009](adr/0009-aws-ingest.md).

```mermaid
flowchart LR
  P["Pipeline<br/>ShiftGuard@1"] -->|OIDC| STS["STS<br/>credenciales temporales"]
  P -->|PutObject| S3["S3 reports/"]
  S3 --> L["Lambda ingest"]
  L --> D[("DynamoDB")]
  L --> H["Security Hub"]
  L -.->|tras 2 reintentos| Q["SQS failures"]
```

## Requisitos

- Una cuenta de AWS y un perfil con permisos de administración **de esa cuenta**.
- Terraform 1.10 o superior y Node 24.
- En Azure DevOps: ShiftGuard 1.5.0 o superior y [AWS Toolkit for Azure DevOps](https://marketplace.visualstudio.com/items?itemName=AmazonWebServices.aws-vsts-tools) 1.15 o superior.

## 1. Desplegar

El GUID de la organización está en `https://dev.azure.com/<organización>/_apis/connectionData`, campo `instanceId`. Ábrelo en un navegador con la sesión iniciada en esa organización. No lo deduzcas de otros identificadores ni lo valides con `vstoken.dev.azure.com/<GUID>/.well-known/openid-configuration`: responde a cualquier GUID. Si es incorrecto, el paso de subida falla con `Could not assume role`, y su log muestra el emisor real (`OIDC Token generated: issuer`).

```bash
export AWS_PROFILE=<perfil>
npm ci
npm run build -w @shiftguard/ingest

# Una sola vez: bucket del estado de Terraform
cd infra/bootstrap
terraform init
terraform apply -var account_id=<cuenta> -var region=us-east-1
terraform output -raw backend_config > ../backend.hcl

cd ..
cp terraform.tfvars.example terraform.tfvars   # y completa los valores
terraform init -backend-config=backend.hcl
terraform apply
```

Si la cuenta ya tiene Security Hub activo, usa `manage_security_hub = false`; si no, `destroy` lo desactivaría. Si ya existe un proveedor OIDC para tu organización de Azure DevOps, impórtalo antes de aplicar.

`backend.hcl` y `terraform.tfvars` no se suben al repositorio.

## 2. Service connection

En **Project settings → Service connections → New → AWS**:

- **Access Key ID** y **Secret Access Key:** vacíos.
- **Role to Assume:** la salida `pipeline_role_arn`.
- **Use OIDC:** marcado.
- **Service connection name:** igual que `ado_service_connection`.
- **Grant access permission to all pipelines:** sin marcar. Autoriza solo los pipelines que deban publicar.

## 3. Paso del pipeline

```yaml
- task: ShiftGuard@1
  name: shiftguard

- task: AWSShellScript@1
  displayName: Enviar el reporte a AWS
  # También cuando falla el gate, pero solo en la rama principal.
  condition: and(succeededOrFailed(), eq(variables['Build.SourceBranch'], 'refs/heads/main'), ne(variables['shiftguard.ShiftGuardReportDir'], ''))
  inputs:
    awsCredentials: shiftguard-aws
    regionName: us-east-1
    scriptType: inline
    inlineScript: |
      set -euo pipefail
      aws s3api put-object \
        --bucket "$REPORTS_BUCKET" \
        --key "reports/$ORGANIZATION/$SYSTEM_TEAMPROJECT/$SYSTEM_DEFINITIONID/$BUILD_BUILDID/shiftguard-report.json" \
        --body "$REPORT_DIR/shiftguard-report.json" \
        --content-type application/json > /dev/null
  env:
    REPORTS_BUCKET: <salida reports_bucket>
    ORGANIZATION: <organización>
    REPORT_DIR: $(shiftguard.ShiftGuardReportDir)
```

## 4. Comprobar

En Security Hub, filtra por **Product name = ShiftGuard**. Si no aparece nada:

- Los logs de la Lambda están en `/aws/lambda/shiftguard-ingest`; `report skipped` indica el motivo.
- Los eventos que fallaron tras los reintentos quedan 14 días en la cola `shiftguard-ingest-failures`.

| En ShiftGuard           | En Security Hub                              |
| ----------------------- | -------------------------------------------- |
| Hallazgo activo         | `RecordState: ACTIVE`                        |
| Corregido               | `RecordState: ARCHIVED`                      |
| Suprimido por excepción | Workflow `SUPPRESSED`, con el motivo en nota |
| Excepción vencida       | Workflow `NEW`                               |

El estado de workflow solo cambia en esas transiciones; lo que edite un analista se respeta.

## Costo

Entre 1 y 2 USD al mes en una cuenta de demostración: 1 USD de la clave KMS y céntimos del resto. Security Hub no cobra las primeras 10 000 importaciones de hallazgos al mes, pero **cada build vuelve a importar todos los hallazgos**: 130 hallazgos por 77 builds ya son 10 000. Inspector se cobra por imagen y viene apagado.

## Eliminar

```bash
terraform -chdir=infra destroy
```

Borra también los reportes. Quedan dos restos temporales: la clave KMS, programada para borrarse a los 7 días (sin costo mientras tanto), y el bucket del estado, que se conserva a propósito. Para quitarlo, vacía todas sus versiones y ejecuta `destroy` en `infra/bootstrap`.
