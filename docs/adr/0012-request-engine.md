# ADR 0012: Request and exception engine

**English** · [Español](0012-request-engine.es.md)

- Status: **accepted** (2026-12-25)
- Adjusts: [ADR 0010](0010-portal-identity-and-api.md), point 6
- Point 7 is changed by [ADR 0015](0015-central-exceptions.md): the pipeline no longer applies exceptions of `shiftguard.yml`
- Builds: step 1 of [REPOSITORY-STANDARD.md](../REPOSITORY-STANDARD.md)

## Context

Exceptions, new repositories and access follow the same path: someone asks, another person decides and a record remains. The first request type being built is the exception, described in [exception-management.md](../security/exception-management.md).

## Decision

1. **The rules are in `packages/core/src/requests`, with no database or network.** Who approves, how long it lasts and which change is allowed are pure functions. The API applies them and the portal uses the same ones to explain what will be asked. This way the store can change without rewriting the rules.
2. **The server provides the facts.** The requester sends the finding, the reason and the date. Severity, repository, number and requester come from the reports and the session.
3. **An exception covers a single finding**, by its fingerprint, in one repository. The portal accepts no broader scopes.
4. **You approve what you read.** Each decision carries the version the page was showing; if someone changed it before, it is rejected. If the severity of the finding changed after it was requested, it cannot be approved: it goes back to the requester.
   If the repository changed the severity with `severityOverrides`, the portal says so and the risk owner also decides.
5. **The change and its record are saved together**, in one transaction. There is no decision without an event, and no event without a decision.
6. **The audit trail is copied to S3 with Object Lock.** A separate Lambda reads each change of the table and writes it to a bucket the API cannot touch. If someone alters an event in the table, the alteration is also copied, next to the original.
7. **The pipeline applies what is in `shiftguard.yml`.** On approval, the portal provides the text ready to take to the repository with a pull request. It names roles and not people, because that file can be public.

## Simplifications

- No drafts are saved on the server, and there is no step to "claim" a request: the version prevents two people from deciding at once.
- "Expiring soon" and "expired" are computed from the date when queried. They do not depend on a scheduled task.

## What is missing

- The task checks who approved since version 1.6, if `governance: aws` or `azure-devops` is chosen ([ADR 0013](0013-governance-modes.md)). With `file`, whoever can merge changes to `shiftguard.yml` can write an exception by hand, so that file must have a required reviewer.
- Notifications, review with CISA KEV and EPSS, and metrics arrive with delivery 4c.

## Consequences

- At least two people are needed to approve a `high` or `critical` finding, besides the requester. `Admin` cannot request or approve.
- Object Lock uses _governance_ mode: it protects against mistakes and against the API, but an AWS account administrator with a special permission can remove it. _Compliance_ mode allows no one to do so, and in a personal account it would prevent deleting the bucket until the retention period ends.
