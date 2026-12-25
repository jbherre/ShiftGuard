# Web portal

**English** · [Español](PORTAL.es.md)

It brings together the repositories of all projects, with the pipelines that scan them, and answers three questions: what is stopped, which fix opens it and what is about to expire.

> **Status:** deployed to a test account. To install it in yours: [AWS.md](AWS.md#5-publish-the-portal).

## See it on your computer

```bash
npm ci
npm run dev -w @shiftguard/portal
```

Open <http://localhost:5174> and press **Sign in**. It does not need AWS or accounts: the real API code answers over sample data in memory.

## Signing in

![Sign-in page](images/portal-login.png)

- An administrator creates the account and assigns the role. There is no public sign-up.
- You sign in with a password and a code from an authenticator app.
- The session closes after 30 minutes without use or after 4 hours.
- An account without a role can sign in, but sees nothing.

## Overview

![Overview with one fix marked](images/portal-overview-light.png)

| Element    | Meaning                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------- |
| Lane       | A repository, with the pipelines that scan it                                               |
| Cell       | A finding; color and size show the severity                                                 |
| Post       | The policy: what is on the left stops the build, what is on the right passes with a warning |
| White post | Some pipeline of the repository is stopped                                                  |
| Green post | All its pipelines pass                                                                      |

In **What opens the gate**, mark one or several fixes. The cells they close are emptied and you see which repositories would open. It is a simulation: it changes nothing in your repositories.

Further down are the 30-day trend, the mean time to fix and the findings about to be due.

## Due dates

| Severity | Days to fix |
| -------- | ----------: |
| Critical |           7 |
| High     |          30 |
| Medium   |          90 |
| Low      |         180 |

## Repositories

![List of repositories with their pipelines](images/portal-repositories.png)

If two pipelines find the same problem in a repository, it counts only once. The exception is the 30-day trend, which adds up the scans of each pipeline.

### One repository

![A repository with its fixes and its vulnerable files](images/portal-repository.png)

- **Vulnerable code:** the files with findings, from worst to best. Choose one to see only its findings.
- **View the code:** opens the file in Azure Repos or GitHub, at the line and commit that were scanned. You need permission to read that repository.
- The repository name and the links arrive with extension 1.6 or later. Before that, each pipeline appears separately.

## One pipeline

![A pipeline with its fixes and its latest scans](images/portal-pipeline.png)

Here each lane is a fix. On the right are the gate status and how many findings stopped each of the latest scans.

## Findings

![Panel of a finding](images/portal-finding.png)

- They are grouped by the change that closes them. They can also be seen not grouped.
- The filters and the open finding stay in the address: copy the link and another person with access will see the same.
- The panel proposes the smallest upgrade that fixes the finding and, separately, the one that closes the most findings of the same package.

## Exceptions

![List of exceptions](images/portal-requests.png)

An exception accepts the risk of **one** finding until a date. It does not hide it: it stays visible and, when the exception expires, the policy applies again.

### Request one

![Form to request an exception](images/portal-request-form.png)

1. Open the finding and press **Request an exception**. `Developer` and `SecurityApprover` can do it.
2. Choose the reason. Each one says how long it can last and who decides.
3. Fill in the fields and send. If the page is closed before that, the text is kept in that tab.

| Reason         | When                                             | What it also asks for                       |
| -------------- | ------------------------------------------------ | ------------------------------------------- |
| Fix pending    | It is real and it will be fixed                  | Person responsible and ticket               |
| Accepted risk  | It is real and the business decides to accept it | The above, plus the impact and the controls |
| False positive | The scanner is wrong                             | The evidence                                |

An exposed secret only allows a false positive: if it is real, it has to be changed.

### Decide

![An exception with its approvals](images/portal-request.png)

| Finding                                                                                           | Who approves                            |
| ------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Low or medium                                                                                     | `SecurityApprover`                      |
| High, critical, accepted risk, with severity changed by the repository, or from the third renewal | `SecurityApprover` and then `RiskOwner` |

- Nobody decides on what they requested, and the two approvals are from different people. `Admin` does not approve.
- Each decision carries a comment.
- If the severity changed after the request, it cannot be approved: changes are requested.
- An approved exception can be revoked at any time.

### Apply it

The page of an approved exception shows the text for `shiftguard.yml`. Take it to the repository with a pull request: **until it is merged, the build keeps stopping**. That file must have a required reviewer, because with `governance: file` the pipeline does not check who approved.

With [`governance: aws`](AWS.md#apply-the-exceptions-approved-in-the-portal) there is nothing to copy: the pipeline reads the exceptions approved in the portal and checks their approvals.

## Audit

`SecurityApprover`, `RiskOwner` and `Admin` see it. It shows the latest 200 changes: who, with which role, when and why. In AWS there is also a copy that the portal cannot modify ([AWS.md](AWS.md)).

## Administration

![Administration panel](images/portal-admin.png)

Only the `Admin` role sees it. It lets you choose between the real data and sample data, to show the portal without showing yours. The change affects only your session and a notice reminds you of it on every page. It also shows which pipelines send reports and when the latest one arrived.

## Public demo

`npm run build:demo -w @shiftguard/portal` creates a static site with invented data, with no login or server: <https://jbherre.github.io/ShiftGuard/>. It lets you see it as a developer, approver or risk owner, and follow a complete exception. What you do is lost when you reload. The [demo.yml](../.github/workflows/demo.yml) workflow publishes it to GitHub Pages on merge into `main`, if Pages is enabled in the repository with _GitHub Actions_ as the source.

## Keyboard

| Key               | Action                                  |
| ----------------- | --------------------------------------- |
| `⌘ K` or `Ctrl K` | Search repositories, findings and pages |
| `J` / `K`         | Next / previous finding in the panel    |
| `Esc`             | Close the panel or the search           |

## Accessibility

Severity never depends on color alone, each chart has its table and, if the system asks for reduced motion, nothing is animated. The tests check each page with axe (WCAG 2.2 AA) in light and dark and at three widths.
