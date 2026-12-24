# Architecture

A modular monolith in one TypeScript repository.

```mermaid
flowchart LR
  B[Browser] --> W[Next.js web]
  W -->|bearer token, server to server| A[NestJS API]
  G[Payment gateway] -->|signed notification| A
  A --> D[Domain library]
  A -->|one database role per transaction| P[(PostgreSQL)]
```

| Part | Responsibility |
|---|---|
| `packages/domain` | Pure rules. No database, clock or network |
| `packages/db` | Schema, views and the helper that sets the role for each transaction |
| `apps/api/identity` | Accounts, sessions, organization approval |
| `apps/api/catalogue` | Offers, products, prices, commission policies, partnerships, supplier replacement |
| `apps/api/leads` | Registration, duplicate check, company answer, decision |
| `apps/api/pipeline` | Stages, activities, messages, shares |
| `apps/api/billing` | Orders, invoices, payments, refunds, ledger, payouts |
| `apps/api/portals` | One controller per audience. Input checks and reads only |
| `apps/web` | Pages. It holds the session in an httpOnly cookie and calls the API from the server |

## Reads and writes

- **Reads by partners, companies and customers** run under their own database role, which can open only their own views. The views filter rows and columns.
- **Writes** first load the record through the caller's view, which proves they may touch it. The change then runs as `app_system`.

## Work that happens with time

Once a minute the API issues due invoices, releases money, ends lead protection and escalates overdue tasks. A database lock allows one run at a time, and a repeated run changes nothing. A job queue is not needed yet ([ADR 4](adr/0004-no-job-queue-yet.md)).

## Events

Every important change writes a `domain_events` row in the same transaction: who, what, details, and which audiences may see it. Timelines and the audit log read from it. Nothing outside the database consumes it yet.

## Adding a payment gateway

Implement `PaymentProvider` in `apps/api/src/billing/providers.ts`, which verifies and reads a notification, then add a webhook route and a way to start a checkout. Everything after `PaymentsService.receive` stays the same.

## Before running in production

Not built: hosting, backups, monitoring, password reset, email verification, two-step sign-in, staff invitations. The sign-in attempt limit is kept in memory, so it is per server.
