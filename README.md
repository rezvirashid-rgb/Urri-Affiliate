# White-label partner sales platform

The owner sells their own catalogue, mostly software and services, through independent sales partners. The platform collects the customer's payment and records what the owner pays the partner and the supplier for each sale. Suppliers are private records. They cannot sign in, and a product shows their brand only when the owner chooses that.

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
| rafi@demo.test, lumen@demo.test | Sales partners. Lumen leads a team |
| mira@demo.test | Sales partner invited by Lumen |
| hana@lotuscafes.example | Customer with an account |
| tania@demo.test | Partner organization with a team in several roles |

`pnpm db:seed` also prints two private customer pages: a full customer portal and a single order page.

`pnpm db:seed` loads a small set and then a year of fictional trading: 12 products, 27 partners and about 150 customers. `pnpm db:seed:small` loads the small set only, which the tests use. Every name and figure is invented.

Demo trading is replayed in seconds, so some history entries share one time.

For a real installation use `pnpm db:migrate`, then `pnpm db:setup` with `ADMIN_NAME`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` set, instead of the demo data. Upgrading an older installation turns its supplier accounts into private records and ends their sign-in; take a backup first. Read [before running in production](docs/architecture.md#before-running-in-production) first.

## Settings

| Variable | Used by | Default |
|---|---|---|
| `DATABASE_ADMIN_URL` | Migrations only | local `postgres` user |
| `DATABASE_URL` | API, as the restricted `app_login` user | local, development password |
| `PORT` | API | 4000 |
| `SWEEP` | API. `off` stops the once-a-minute jobs | on |
| `ALLOW_TEST_PAYMENTS` | API. `yes` allows test payments in production mode | off |
| `TEST_PAYMENT_SECRET` | API, signs test payment notifications | random |
| `SECRETS_KEY` | API. 32 random bytes in base64. Encrypts payout accounts. Production does not store them without it | fixed development key |
| `APP_URL` | API. Public address of the website, used in links and emails | http://localhost:3000 |
| `SMTP_URL`, `MAIL_FROM` | API. Mail server and sender. Without them, emails wait in the `outbox` table | not set |
| `INBOUND_ADDRESS` | API. Address people write to, for example hello@example.com. Answers go to hello+key@example.com. Without it, emails offer no answer by email | not set |
| `INBOUND_SECRET` | API. Checks the signature of arriving emails, see [email in both directions](docs/architecture.md#email-in-both-directions) | random |
| `MEETING_BASE_URL` | API. Start of automatic links for online demos, for example a Jitsi server | not set, staff paste a link |
| `ANTHROPIC_API_KEY` | API. Turns on the sales assistant | not set, assistant hidden |
| `ASSISTANT_MODEL` | API. Claude model for the assistant | set in `assistant.service.ts` |
| `RATE_LIMITS` | API. `off` removes request limits, for tests only | on |
| `TRUST_PROXY` | API. Addresses of proxies in front of it, so limits see the visitor's address | `loopback` |
| `API_URL` | Web | http://localhost:4000 |
| `PLATFORM_NAME` | Web, setup and demo data | Referral Program |
| `INSECURE_COOKIES` | Web. `yes` allows sign-in over plain HTTP, for tests only | off |

Change the `app_login` password before using a shared database.

To try the assistant on your own computer, sign in instead of making a key, and set `ANTHROPIC_PROFILE` to the profile name:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

The assistant sends published product facts and the partner's question to Anthropic. The default model needs 30-day data retention there.

## Check it

| Command | What it covers |
|---|---|
| `pnpm typecheck` | All packages |
| `pnpm test` | Money, commission, attribution and rules |
| `pnpm test:db` | Ledger, permissions and append-only records in PostgreSQL |
| `pnpm test:api` | Whole deals through the API, including the search for leaked supplier names |
| `pnpm --filter @app/web build && pnpm test:e2e` | In a browser: one sale from a new product to payout, a customer who registers and buys without a partner, a spreadsheet import, one customer from a referral link to a rating, and every screen for each role at phone, tablet and computer width, with an accessibility check |

## Read more

- [Scope and improvements](docs/scope.md)
- [Architecture](docs/architecture.md)
- [Data model](docs/data-model.md)
- [Who sees what](docs/visibility.md)
- [Money and commission](docs/money.md)
- [Workflows](docs/workflows.md)
- [Permissions](docs/permissions.md)
- [Design system](docs/design-system.md)
- [Roadmap and open decisions](docs/roadmap.md)
- [Decision records](docs/adr/)

```
packages/domain   Rules with no database: money, pricing, commission, screening
packages/db       SQL migrations, role-specific views, transaction helper
apps/api          NestJS API
apps/web          Next.js site for visitors, customers, partners and the platform desk
```
