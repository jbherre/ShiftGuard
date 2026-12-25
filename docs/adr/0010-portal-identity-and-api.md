# ADR 0010: Portal identity, API and exceptions

**English** · [Español](0010-portal-identity-and-api.es.md)

- Status: **accepted** (2026-12-21)
- Adjusts: [ADR 0001](0001-portal-hosting.md) and [ARCHITECTURE.md](../ARCHITECTURE.md)
- Point 6 is adjusted by [ADR 0012](0012-request-engine.md)

## Context

The initial design assumed an Azure DevOps organization connected to Microsoft Entra ID. The reference organization uses personal Microsoft accounts, and Entra applications do not allow those accounts for the Azure DevOps resource. So the portal cannot act in Azure DevOps with the user's identity, and storing a PAT is not acceptable.

## Decision

1. **Identity:** Amazon Cognito, with no public sign-up, mandatory MFA (TOTP) and one group per role. The API only uses standard OpenID Connect, so Entra ID can be federated later.
2. **Public client with PKCE:** there is no client secret. The server exchanges the code, validates the ID token and **discards all tokens**: the portal calls no one on the user's behalf.
3. **Own session:** a random identifier in a `__Host-` cookie with `SameSite=Strict`; only its hash is stored in DynamoDB. It expires after 30 minutes of inactivity or after 4 hours. The cookie of the login attempt is `Lax`, because it must come back in a redirect from another site.
4. **Lambda with a signed URL, without API Gateway:** CloudFront signs each request (OAC) and AWS rejects any other. The browser must send the SHA-256 of the body in `x-amz-content-sha256` when there is a body.
5. **Configuration in SSM:** the Lambda cannot receive the CloudFront domain as an environment variable, because the distribution depends on the Lambda URL. Terraform writes the values, all public, to a parameter.
6. **Exceptions without a PR (delivery 4b):** the portal registry is the source of truth and the task reads the approved exceptions with OIDC. If it cannot read them, it suppresses nothing.
7. **Audit with Object Lock (delivery 4b):** allowing only `PutItem` does not make it immutable, because `PutItem` also replaces an existing record.
8. **"Scan now"** stays in the Azure DevOps hub, where the user already has their identity.

## Alternatives

| Option                         | Why not                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Entra ID as login              | Requires an own tenant and does not provide the Azure DevOps identities, which are not in Entra here   |
| API Gateway HTTP API           | Its public address can be called without going through CloudFront; adds a service with nothing missing |
| Keep the tokens in the session | More damage if the table leaks, and no feature needs them                                              |
| Tokens in the browser          | An XSS would take them                                                                                 |

## Consequences

- Portal users are created separately from Azure DevOps users.
- A role change applies at the next login, within 4 hours at most.
- Passkeys are pending: today the second factor is an authenticator app.
