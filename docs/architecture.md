# Architecture

A modular monolith in one TypeScript repository.

```mermaid
flowchart LR
  B[Browser] --> W[Next.js web]
  W -->|bearer token, server to server| A[NestJS API]
  G[Payment gateway] -->|signed notification| A
  A -->|email, webhooks| O[Outside systems]
  A -->|approved facts only| C[Claude API]
  A --> D[Domain library]
  A -->|one database role per transaction| P[(PostgreSQL)]
```

| Part | Responsibility |
|---|---|
| `packages/domain` | Pure rules. No database, clock or network |
| `packages/db` | Schema, views and the helper that sets the role for each transaction |
| `apps/api/identity` | Registration, sessions, two-step sign-in, invitations, teams, account switching, notice settings, email confirmation, new passwords |
| `apps/api/account` | Profile, team, tasks, private notes, payout accounts, API keys, webhooks |
| `apps/api/admin` | Staff, plans, tax rates, categories, sales processes, email texts |
| `apps/api/catalogue` | Suppliers, purchase prices, products, spreadsheet import, prices, commission policies, partnerships, supplier replacement, listing details, options, exclusivity, sales material, courses |
| `apps/api/crm` | A partner's own customers, contacts, referral links, enquiries |
| `apps/api/booking` | Team hours, free times, bookings, moving, cancelling, calendar files |
| `apps/api/marketing` | Brand kits, templates, partners' posts and flyers |
| `apps/api/conversations` | Messages between customer, partner and desk, held texts, arriving email |
| `apps/api/leads` | Registration, duplicate check, score, warnings, decision |
| `apps/api/pipeline` | Stages, activities, shares, demo requests and results |
| `apps/api/billing` | Quotes, orders, invoices, payments, refunds, chargebacks, ledger, plan fees, payouts |
| `apps/api/customers` | Private customer links, customer accounts, and everything a customer can do in both |
| `apps/api/support` | Support requests, disputes and appeals |
| `apps/api/insights` | Results, forecast, statements, spreadsheets |
| `apps/api/files`, `outbox`, `assistant` | Documents, email and webhook delivery, AI drafts |
| `apps/api/portals` | One controller per audience. Input checks and reads only |
| `apps/web` | Pages. It holds the session in an httpOnly cookie and calls the API from the server |

## Reads and writes

- **Reads by partners and customers** run under their own database role, which can open only their own views. The views filter rows and columns.
- **Writes** first load the record through the caller's view, which proves they may touch it. The change then runs as `app_system`.

## Work that happens with time

Once a minute the API issues due invoices and plan fees, releases money, ends lead protection and old quotes, sends reminders for demos, renewals and quiet deals, invites customers to planned check-ins, and escalates overdue tasks and support requests. A database lock allows one run at a time, and a repeated run changes nothing. Emails and webhooks wait in an `outbox` table and are retried with growing pauses ([ADR 4](adr/0004-no-job-queue-yet.md)).

Each timed job runs on its own. Three failures in a row open a task and email the team. Once a day the amounts owed are compared with the books.

## Email in both directions

Every message is also sent by email, with the whole text and an answer address that holds the conversation's key. A receiving service posts each arriving email to `POST /webhooks/email`. The API then checks, in this order:

1. The signature and the time of the notification. A wrong or old one is refused.
2. Whether the email was already received, or is an automatic answer. Then nothing is posted.
3. Whether the sender's domain is proven (DMARC, or a DKIM signature from the same domain).
4. Whether the sender belongs to the conversation: its contact person or a confirmed colleague, the partner's sales staff, or the platform's staff.

Whatever fails step 3 or 4 waits under Messages for the desk, which adds or dismisses it. An email without a key goes to the sender's only conversation, or starts a new one that the desk turns into an enquiry. Quoted text is cut off, and attachments are counted but not kept.

`conversations/mail.ts` holds the interface for receiving services and one plain signed format. A real service needs its own small class, or a script that forwards in this format.

## Events

Every important change writes a `domain_events` row in the same transaction: who, what, details, and which audiences may see it. Timelines, notifications, webhooks and the audit log follow from it.

## Adding a payment gateway

Implement `PaymentProvider` in `apps/api/src/billing/providers.ts`, which verifies and reads a notification, then add a webhook route and a way to start a checkout. Everything after `PaymentsService.receive` stays the same.

## Before running in production

- Set `SECRETS_KEY`, `APP_URL`, `SMTP_URL` and `MAIL_FROM`, and change the `app_login` password.
- Not built: hosting, backups, an outside monitor, virus scanning of uploaded files. Point a monitor at `GET /health`, which fails when timed work stops.
- Files are stored in PostgreSQL. Move them to object storage when they grow.
- Request limits and wrong sign-in tries are counted in the database, so they hold across servers.
- Run `pnpm load` against a copy with real-sized data before opening to many users.
- Serve the web app over HTTPS only. It tells browsers to insist on it and to run only its own scripts.

## Connecting other software

- **API keys.** An account whose plan allows it can create a key. It works like that person's session and is limited by the same views.
- **Webhooks.** Each delivery is signed with the secret shown once when the address is added.
- **Assistant.** It sees only what the calling partner can already read, so it cannot reveal a hidden supplier. Its drafts are for a person to check, and nothing is sent automatically.

## Booking

`packages/domain/src/booking.ts` works out free times from a person's weekly hours, time off, planned meetings, notice and break. It works on that person's own clock, so nine o'clock stays nine o'clock when summer time starts. `GET /public/times` gives the union for the whole team, as moments only.

A booking works the times out again, waits its turn, and goes to the free person with the fewest meetings ahead. The database refuses an overlap in any case. The booker gets an email in their own time zone with a calendar file, and a link that moves or cancels this one meeting. A later calendar file has the same id and a higher number, so calendar apps replace the entry.

To sync with Google or Microsoft later, add their busy times to `busy` in `BookingService.free` and write the meeting out in `ready` and `tell`. Nothing else needs to know.

## Marketing pictures

`apps/web/components/paint.ts` draws a piece on a canvas in the partner's browser. Previews and downloads use the same code, so they cannot differ. The browser shapes the letters, which is why Bangla comes out right without a font engine on the server. The server keeps words, size and choices only, never the finished picture.

Each piece owns one referral link. Visits, enquiries and sales are counted through that link, so a post, a flyer and a plain link are measured the same way.
