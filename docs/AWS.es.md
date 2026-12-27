# Hallazgos en AWS Security Hub

[English](AWS.md) · **Español**

Opcional. Cada build de la rama principal sube su reporte a S3 con credenciales temporales (OIDC); una Lambda lo valida, guarda el estado en DynamoDB e importa los hallazgos en Security Hub. Decisiones: [ADR 0009](adr/0009-aws-ingest.es.md).

```mermaid
flowchart LR
  P["Pipeline<br/>ShiftGuard@1"] -->|OIDC| STS["STS<br/>credenciales temporales"]
  P -->|PutObject| S3["S3 reports/"]
  S3 --> L["Lambda ingest"]
  L --> D[("DynamoDB")]
  L --> H["Security Hub"]
  L -.->|tras 2 reintentos| Q["SQS failures"]
```

## Servicios que usa

| Servicio            | Para qué sirve aquí                                                                       | Estado         |
| ------------------- | ----------------------------------------------------------------------------------------- | -------------- |
| IAM y STS           | El pipeline recibe credenciales temporales que solo permiten subir reportes               | Ingesta        |
| S3                  | Guarda los reportes 90 días y el estado de Terraform                                      | Ingesta        |
| Lambda `ingest`     | Valida cada reporte y actualiza qué hallazgos siguen, se corrigieron o volvieron          | Ingesta        |
| DynamoDB            | Escaneos y hallazgos; con el portal, también pipelines, sesiones, solicitudes y auditoría | Ingesta/portal |
| Security Hub        | Muestra los hallazgos junto a los demás de la cuenta                                      | Ingesta        |
| SQS                 | Conserva 14 días los reportes que fallaron                                                | Ingesta        |
| KMS                 | Cifra reportes y tablas con una clave propia que rota                                     | Ingesta        |
| CloudWatch Logs     | Registros de las Lambdas, 30 días                                                         | Ingesta        |
| CloudFront          | Única entrada del portal: HTTPS, cabeceras de seguridad y caché                           | Portal         |
| S3 (páginas)        | Archivos del portal; solo CloudFront puede leerlos                                        | Portal         |
| Lambda `api`        | Sesión, permisos y consultas                                                              | Portal         |
| Cognito             | Usuarios, contraseña, MFA obligatorio y un grupo por rol                                  | Portal         |
| SSM Parameter Store | Configuración de la API, sin secretos                                                     | Portal         |
| Lambda `audit`      | Copia cada cambio de la auditoría al bucket protegido                                     | Portal         |
| S3 (auditoría)      | Copia con Object Lock: no se puede cambiar ni borrar durante un año                       | Portal         |
| Lambda `registry`   | Publica en S3 las excepciones aprobadas, sin correos, para que las lea el pipeline        | Portal         |
| CloudWatch Alarms   | Avisan si algo no se procesó, no se copió o alguien lo cambió                             | Ingesta/portal |
| SNS y Budgets       | Envían por correo las alarmas y el aviso de gasto                                         | Opcional       |
| Inspector           | Revisa imágenes de contenedor en ECR                                                      | Apagado        |

`terraform apply` crea las dos partes. El portal necesita además el [paso 5](#5-publicar-el-portal).

```mermaid
flowchart LR
  U["Navegador"] --> CF["CloudFront"]
  CF --> W["S3 páginas"]
  CF -->|"/api/*, petición firmada"| A["Lambda api"]
  U -->|"contraseña y MFA"| C["Cognito"]
  A -->|"canjea el código"| C
  A --> D[("DynamoDB")]
  A --> P["SSM configuración"]
```

## Capacidad

Nadie ha hecho aún una prueba de carga. Estas cifras son una estimación.

CloudFront, S3, Cognito y DynamoDB (bajo demanda) crecen solos. El límite es Lambda: una cuenta nueva puede tener **10 ejecuciones simultáneas**, que comparten `ingest` y `api`.

| Si cada petición tarda | Peticiones por segundo con 10 ejecuciones | Personas usando el portal a la vez\* |
| ---------------------- | ----------------------------------------: | -----------------------------------: |
| 200 ms                 |                                        50 |                             unas 500 |
| 500 ms                 |                                        20 |                             unas 200 |

\* Suponiendo una petición cada 10 segundos por persona.

- **Para crecer:** pedir a AWS que suba el límite de ejecuciones simultáneas. La solicitud no tiene costo; el uso adicional, sí.
- **Siguiente límite:** la API lee todos los hallazgos para responder. Con muchos miles tardará más, y habrá que guardar resúmenes ya calculados.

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
npm run build -w @shiftguard/api
npm run build -w @shiftguard/audit
npm run build -w @shiftguard/registry
npm run build -w @shiftguard/scheduler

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

### Aplicar las excepciones aprobadas en el portal

Con la extensión 1.6 o posterior. Un paso previo descarga las excepciones aprobadas de ese repositorio, y la tarea comprueba quién las aprobó:

```yaml
- task: AWSShellScript@1
  displayName: Leer las excepciones aprobadas
  inputs:
    awsCredentials: shiftguard-aws
    regionName: us-east-1
    scriptType: inline
    inlineScript: |
      set -euo pipefail
      encode() { python3 -c 'import sys, urllib.parse as u; print(u.quote(sys.argv[1], safe=""))' "$1"; }
      mkdir -p "$EXCEPTIONS_DIR"
      aws s3 sync --delete --only-show-errors \
        "s3://$REPORTS_BUCKET/registry/$(encode "$ORGANIZATION")/$(encode "$SYSTEM_TEAMPROJECT")/$(encode "$BUILD_REPOSITORY_NAME")/" \
        "$EXCEPTIONS_DIR"
  env:
    REPORTS_BUCKET: <salida reports_bucket>
    ORGANIZATION: <organización>
    EXCEPTIONS_DIR: $(Agent.TempDirectory)/shiftguard-exceptions

- task: ShiftGuard@1
  name: shiftguard
  inputs:
    governance: aws
    exceptionsDirectory: $(Agent.TempDirectory)/shiftguard-exceptions
```

- Las excepciones de `shiftguard.yml` nunca se aplican (desde la versión 1.8). Pide en el portal las que sigan haciendo falta. Ese archivo solo puede hacer el gate **más estricto**: `exclude`, `tools`, un umbral más permisivo o una severidad más baja tampoco se aplican.
- **Umbral mínimo:** con AWS no hay uno central. Fija `failOnSeverity` y `tools` en la tarea y exige esa plantilla en los pipelines.
- `ORGANIZATION` debe estar escrita igual que en el paso de subida: S3 distingue mayúsculas. Si no coincide, el paso falla por permisos.
- La tarea solo aplica las excepciones si el código escaneado es del repositorio que nombra `Build.Repository.Name`. Cuando otro repositorio dispara el pipeline, esa variable cambia: el log lo dice y no se suprime nada.
- **Repositorios de GitHub:** el prefijo es `registry/github.com/$BUILD_REPOSITORY_NAME/`, sin codificar, y cada repositorio se autoriza en la variable `github_repositories` de Terraform.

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

## 5. Publicar el portal

Desde la raíz del repositorio, con `BUCKET` y `DISTRIBUTION` tomados de las salidas `portal_bucket` y `portal_distribution_id`:

```bash
npm run build -w @shiftguard/portal
aws s3 cp portal/dist/assets "s3://$BUCKET/assets" --recursive --cache-control "public, max-age=31536000, immutable"
aws s3 cp portal/dist "s3://$BUCKET" --recursive --exclude "assets/*" --cache-control "no-cache"
aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION" --paths "/*"
```

Crea cada usuario y asígnale un rol: `Viewer`, `Developer`, `SecurityApprover`, `RiskOwner` o `Admin`. Cognito le envía una contraseña temporal que vence a los 3 días.

```bash
aws cognito-idp admin-create-user --user-pool-id "$USER_POOL" --username persona@example.com --user-attributes Name=email,Value=persona@example.com Name=email_verified,Value=true --desired-delivery-mediums EMAIL
aws cognito-idp admin-add-user-to-group --user-pool-id "$USER_POOL" --username persona@example.com --group-name Viewer
```

La dirección está en la salida `portal_url`. El portal se llena con el primer reporte que llegue después de instalarlo.

## Costo

Entre 1 y 2 USD al mes en una cuenta de demostración: 1 USD de la clave KMS y céntimos del resto. Security Hub no cobra las primeras 10 000 importaciones de hallazgos al mes, pero **cada build vuelve a importar todos los hallazgos**: 130 hallazgos por 77 builds ya son 10 000. Inspector se cobra por imagen y viene apagado.

## Auditoría protegida

Cada solicitud y cada decisión se guardan en la tabla `shiftguard-audit`. Una Lambda aparte copia cada cambio al bucket de la salida `audit_bucket`, al que la API no tiene acceso. Object Lock lo retiene 365 días (`audit_retention_days`) en modo _governance_: solo un administrador con un permiso especial puede quitarlo antes.

Dos [alarmas](#alarmas-y-presupuesto) de CloudWatch deben estar siempre en verde:

| Alarma                        | Qué significa                      | Qué hacer                                                                                                                           |
| ----------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `shiftguard-audit-not-copied` | Un registro no llegó al bucket     | Corregir la causa el mismo día: el cambio se olvida a las 24 horas y la Lambda lo intenta durante 12. El original sigue en la tabla |
| `shiftguard-audit-changed`    | Alguien cambió o borró un registro | Comparar la tabla con el bucket, que conserva el original y el cambio                                                               |

Otras dos vigilan las excepciones que lee el pipeline:

| Alarma                            | Qué significa                               | Qué hacer                                                                                        |
| --------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `shiftguard-registry-not-updated` | Un cambio no se publicó tras los reintentos | Corregir la causa pronto: puede ser una revocación que el pipeline todavía no conoce             |
| `shiftguard-registry-refused`     | Un evento no se entendió y se saltó         | Buscar el motivo en `/aws/lambda/shiftguard-registry` y comparar la solicitud con su publicación |

Y una, los reportes:

| Alarma                     | Qué significa                                | Qué hacer                                                                                                                            |
| -------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `shiftguard-ingest-failed` | Un reporte no se procesó tras los reintentos | Buscar la causa en `/aws/lambda/shiftguard-ingest`, corregirla y vaciar la cola. El siguiente build de ese pipeline pone todo al día |

### Alarmas y presupuesto

Pon `alert_email` en `terraform.tfvars` y aplica. AWS envía un correo a esa dirección: **hasta que abras su enlace no llega ninguna alarma**. Sin `alert_email` no hay avisos ni presupuesto, y hay que mirar las alarmas en CloudWatch.

- Llega un correo cuando una alarma se activa. No se repite mientras siga activa, así que vacía su cola al corregir la causa.
- El presupuesto cubre **toda la cuenta**, no solo ShiftGuard. Avisa al pasar el 80 % de `monthly_budget_usd` (10 USD por defecto) o si AWS prevé que el mes lo supere. No detiene nada.

### Avisos de excepciones

La Lambda `shiftguard-scheduler` escribe a las personas sobre las solicitudes de excepción.

**Cada 10 minutos**, cuando una solicitud cambia:

| Qué pasó                               | A quién                                                                |
| -------------------------------------- | ---------------------------------------------------------------------- |
| Espera una decisión                    | Quienes pueden tomarla, según su rol. Nunca a quien pidió la excepción |
| Necesita cambios, aprobada o rechazada | Quien la pidió                                                         |
| Revocada                               | Quien la pidió y quienes la aprobaron                                  |

Si cambia dos veces en ese rato, solo se avisa de la última. No se avisa de cambios de hace más de tres días, así que al activarlo no llegan avisos antiguos.

**Una vez al día**, a las 13:00 UTC, escribe a quien pidió cada excepción cuando faltan 14, 7 y 1 días, y cuando vence. En ese último caso escribe también a quienes la aprobaron. El correo solo lleva el número, la fecha y el enlace al portal, y cada persona recibe uno con todas sus excepciones.

También avisa, una sola vez, a quien pidió la excepción y a quienes la aprobaron cuando la vulnerabilidad que cubre es especialmente peligrosa:

- **CISA KEV:** alguien ya la está explotando.
- **EPSS:** la probabilidad de que la exploten en los próximos 30 días llega al 10 %.

La excepción **sigue vigente**: una persona la revisa y, si hace falta, la revoca en el portal. La Lambda descarga las listas públicas completas, así que nadie de fuera sabe qué vulnerabilidades ha aceptado la empresa. El aviso solo cubre hallazgos con número CVE.

1. Pon `notice_sender` en `terraform.tfvars` y aplica. Sin él no se crea nada de esto.
2. Abre el enlace que AWS envía a esa dirección.
3. Una cuenta nueva está en el _sandbox_ de SES: **solo puede escribir a direcciones verificadas**. Para probar, verifica también la de quien recibe. Para usarlo con todo el equipo, pide el acceso a producción en la consola de SES.

Usa una dirección de un dominio tuyo, verificado en SES con DKIM. Con una de Gmail u otro proveedor, muchos de estos correos acabarán como spam.

Si `shiftguard-scheduler-failed` se activa, busca la causa en `/aws/lambda/shiftguard-scheduler`: `notice not sent` si alguien no recibió su aviso, `threat list not read` si no se pudo leer KEV o EPSS. En la siguiente ejecución se vuelve a intentar solo lo que faltó; los avisos de fecha y de decisiones, durante tres días. ShiftGuard no se entera de los correos que rebotan después de enviados. Para probarlo sin esperar:

```bash
aws lambda invoke --function-name shiftguard-scheduler /dev/stdout
aws lambda invoke --function-name shiftguard-scheduler --cli-binary-format raw-in-base64-out --payload '{"job":"decisions"}' /dev/stdout
```

### Volver a publicar las excepciones

El stream recuerda un día. Hazlo **después del primer despliegue** del registro, si ya había excepciones aprobadas, y cuando suene una de esas dos alarmas. Usa tus credenciales de administración y puede repetirse sin riesgo: siempre queda la última versión de cada solicitud.

```bash
REPORTS_BUCKET=<salida reports_bucket> node services/registry/dist-tools/republish.mjs
```

## Eliminar

El registro de solicitudes y su auditoría están protegidos: `destroy` falla antes de borrarlos por error. Si de verdad quieres perderlos:

1. Quita la protección contra borrado de las tablas `shiftguard-requests` y `shiftguard-audit`.
2. Vacía el bucket de auditoría (salida `audit_bucket`), con todas sus versiones. Durante el plazo de Object Lock, un año por defecto, solo puede hacerlo un administrador con el permiso `s3:BypassGovernanceRetention`.
3. Ejecuta:

```bash
terraform -chdir=infra destroy
```

Borra también los reportes. Quedan dos restos temporales: la clave KMS, programada para borrarse a los 30 días (sin costo mientras tanto), y el bucket del estado, que se conserva a propósito. Para quitarlo, vacía todas sus versiones y ejecuta `destroy` en `infra/bootstrap`.
