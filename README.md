# White-label partner sales platform

The platform sells products from many companies through independent sales partners. It collects the customer's payment, pays the company and the partner, and stays in the middle of all communication. Each product is sold either under the platform's name (company hidden) or under the company's own brand.

"Referral Program" is a placeholder name. Set `PLATFORM_NAME` to change it.

## Run it

You need Node 22, pnpm 10 and PostgreSQL 16.

```bash
pnpm install
```

```bash
pnpm db:reset && pnpm db:seed
```

```bash
pnpm dev:api
```

```bash
pnpm dev:web
```

Open http://localhost:3000. `db:reset` erases the database it points at. Demo accounts all use the password `demo-password-1`:

| Email | Who |
|---|---|
| desk@demo.test | Platform team |
| rafi@demo.test, lumen@demo.test | Sales partners |
| orbit@demo.test, vega@demo.test | Companies, hidden from partners |
| forge@demo.test | Company selling under its own brand |

Demo trading is replayed in seconds, so history entries share one time although invoices and payouts are spread over four months.

For a real installation use `pnpm db:migrate`, then `pnpm db:setup` with `ADMIN_NAME`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` set, instead of the demo data.

## Settings

| Variable | Used by | Default |
|---|---|---|
| `DATABASE_ADMIN_URL` | Migrations only | local `postgres` user |
| `DATABASE_URL` | API, as the restricted `app_login` user | local, development password |
| `PORT` | API | 4000 |
| `SWEEP` | API. `off` stops the once-a-minute jobs | on |
| `ALLOW_TEST_PAYMENTS` | API. `yes` allows test payments in production mode | off |
| `TEST_PAYMENT_SECRET` | API, signs test payment notifications | random |
| `API_URL` | Web | http://localhost:4000 |
| `PLATFORM_NAME` | Web, setup and demo data | Referral Program |
| `INSECURE_COOKIES` | Web. `yes` allows sign-in over plain HTTP, for tests only | off |

Change the `app_login` password before using a shared database.

## Check it

| Command | What it covers |
|---|---|
| `pnpm typecheck` | All packages |
| `pnpm test` | Money, commission, attribution and rules |
| `pnpm test:db` | Ledger, permissions and append-only records in PostgreSQL |
| `pnpm test:api` | Whole deals through the API, including the search for leaked company names |
| `pnpm --filter @app/web build && pnpm test:e2e` | One sale in a browser, offer to payout |

## Read more

- [Scope and improvements](docs/scope.md)
- [Architecture](docs/architecture.md)
- [Data model](docs/data-model.md)
- [Who sees what](docs/visibility.md)
- [Money and commission](docs/money.md)
- [Workflows](docs/workflows.md)
- [Permissions](docs/permissions.md)
- [Roadmap and open decisions](docs/roadmap.md)
- [Decision records](docs/adr/)

```
packages/domain   Rules with no database: money, pricing, commission, screening
packages/db       SQL migrations, role-specific views, transaction helper
apps/api          NestJS API
apps/web          Next.js site for partners, companies, the platform desk and customers
```
