# ADR 0010: Identidad, API y excepciones del portal

[English](0010-portal-identity-and-api.md) · **Español**

- Estado: **aceptado** (2026-12-21)
- Ajusta: [ADR 0001](0001-portal-hosting.es.md) y [ARCHITECTURE.es.md](../ARCHITECTURE.es.md)
- El punto 6 lo ajusta el [ADR 0012](0012-request-engine.es.md)

## Contexto

El diseño inicial suponía una organización de Azure DevOps conectada a Microsoft Entra ID. La organización de referencia usa cuentas Microsoft personales, y las aplicaciones de Entra no admiten esas cuentas para el recurso Azure DevOps. Por eso el portal no puede actuar en Azure DevOps con la identidad del usuario, y guardar un PAT no es aceptable.

## Decisión

1. **Identidad:** Amazon Cognito, sin registro público, con MFA obligatorio (TOTP) y un grupo por rol. El API solo usa OpenID Connect estándar, así que Entra ID se puede federar después.
2. **Cliente público con PKCE:** no hay secreto de cliente. El servidor canjea el código, valida el ID token y **descarta todos los tokens**: el portal no llama a nadie en nombre del usuario.
3. **Sesión propia:** identificador aleatorio en una cookie `__Host-` con `SameSite=Strict`; en DynamoDB se guarda solo su hash. Vence a los 30 minutos de inactividad o a las 4 horas. La cookie del intento de login es `Lax`, porque debe volver en una redirección desde otro sitio.
4. **Lambda con URL firmada, sin API Gateway:** CloudFront firma cada petición (OAC) y AWS rechaza cualquier otra. El navegador debe enviar el SHA-256 del cuerpo en `x-amz-content-sha256` cuando hay cuerpo.
5. **Configuración en SSM:** la Lambda no puede recibir el dominio de CloudFront como variable de entorno, porque la distribución depende de la URL de la Lambda. Terraform escribe los valores, todos públicos, en un parámetro.
6. **Excepciones sin PR (entrega 4b):** el registro del portal es la fuente de verdad y la tarea lee con OIDC las excepciones aprobadas. Si no puede leerlas, no suprime nada.
7. **Auditoría con Object Lock (entrega 4b):** permitir solo `PutItem` no la hace inmutable, porque `PutItem` también reemplaza un registro existente.
8. **"Escanear ahora"** sigue en el hub de Azure DevOps, donde el usuario ya tiene su identidad.

## Alternativas

| Opción                          | Por qué no                                                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Entra ID como login             | Exige un tenant propio y no aporta las identidades de Azure DevOps, que aquí no están en Entra              |
| API Gateway HTTP API            | Su dirección pública se puede llamar sin pasar por CloudFront; añade un servicio sin aportar nada que falte |
| Guardar los tokens en la sesión | Más daño si se filtra la tabla, y ninguna función los necesita                                              |
| Tokens en el navegador          | Un XSS se los llevaría                                                                                      |

## Consecuencias

- Los usuarios del portal se crean aparte de los de Azure DevOps.
- Un cambio de rol se aplica en el siguiente login, como máximo a las 4 horas.
- Las passkeys quedan pendientes: hoy el segundo factor es una app de autenticación.
