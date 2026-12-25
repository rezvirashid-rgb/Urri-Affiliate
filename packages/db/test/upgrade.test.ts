import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Database, databaseUrls, migrate, recreate } from '../src/index.ts'

/** A database that already holds companies with logins is moved to private supplier records. */
const { admin, app } = databaseUrls('partner_platform_test_upgrade')
let owner: Database
const one = async (sql: string, values: unknown[] = []) => (await owner.pool.query(sql, values)).rows[0]
const MONEY = ['ledger_transactions', 'ledger_entries', 'payables', 'payouts', 'payments', 'invoices', 'orders', 'payout_accounts', 'domain_events', 'users']
const money = async () => Object.fromEntries(await Promise.all(MONEY.map(async (t) => [t, (await owner.pool.query(`SELECT to_jsonb(x)::text AS r FROM core.${t} x ORDER BY 1`)).rows])))
let before: Record<string, unknown>, orbit: string, late: string

beforeAll(async () => {
  await recreate(admin)
  await migrate(admin, app, '005_module_views.sql')
  owner = new Database(admin)
  const org = async (kind: string, name: string, status: string) => (await one(`INSERT INTO core.organizations (kind, name, country, status) VALUES ($1, $2, 'BD', $3) RETURNING id`, [kind, name, status])).id
  const user = async (orgId: string, email: string, role: string) => {
    const { id } = await one(`INSERT INTO core.users (email, name, password_hash, phone) VALUES ($1, 'Sami Haque', 'x', '+880 1700') RETURNING id`, [email])
    await one(`INSERT INTO core.memberships (user_id, org_id, role) VALUES ($1, $2, $3)`, [id, orgId, role])
    await one(`INSERT INTO core.sessions (token_hash, user_id, org_id, expires_at) VALUES (sha256($1::bytea), $2, $3, now() + interval '1 day')`, [email, id, orgId])
    return id
  }
  orbit = await org('supplier', 'Orbit Systems', 'active'); late = await org('supplier', 'Waiting Ltd', 'pending')
  const partner = await org('partner', 'Partner', 'active')
  await user(orbit, 'sales@orbit.test', 'sales'); const boss = await user(orbit, 'boss@orbit.test', 'admin'); await user(partner, 'p@p.test', 'admin')
  const { id: category } = await one(`INSERT INTO core.categories (slug, name) VALUES ('x', 'X') RETURNING id`)
  await one(`INSERT INTO core.supplier_offers (supplier_org_id, title, description, category_id, billing, currency, pricing_model, net_price_minor, white_label_allowed) VALUES ($1, 'ERP', '', $2, 'monthly', 'USD', 'net', 100, true)`, [orbit, category])
  await one(`INSERT INTO core.payout_accounts (org_id, method, holder, institution, country, hint, details_encrypted, created_by) VALUES ($1, 'bank', 'Orbit', 'Bank', 'BD', '1234', 'x', $2)`, [orbit, boss])
  await one(`INSERT INTO core.tasks (dedupe_key, kind, title, org_id, due_at) VALUES ('deliver:1', 'deliver', 'Deliver the order', $1, now()), ('content:1', 'review_content', 'Check it', NULL, now())`, [orbit])
  const { id: entity } = await one(`INSERT INTO core.legal_entities (code, name, currencies) VALUES ('X', 'X', '{USD}') RETURNING id`)
  await one(`INSERT INTO core.payouts (entity_id, org_id, currency, amount_minor) VALUES ($1, $2, 'USD', 500)`, [entity, orbit])
  await one(`WITH t AS (INSERT INTO core.ledger_transactions (entity_id, currency, kind, source_id) VALUES ($1, 'USD', 'payment', gen_random_uuid()) RETURNING id)
    INSERT INTO core.ledger_entries (transaction_id, account, org_id, amount_minor) SELECT t.id, x.account, x.org, x.amount FROM t, (VALUES ('cash', NULL::uuid, 500), ('supplier_held', $2::uuid, -500)) x(account, org, amount)`, [entity, orbit])
  before = await money()
  await migrate(admin, app)
})
afterAll(() => owner.close())

describe('moving from supplier accounts to supplier records', () => {
  it('leaves money, bank accounts, people and history exactly as they were', async () => { expect(await money()).toEqual(before) })
  it('keeps the administrator as the contact person, and activates a supplier who was waiting', async () => {
    expect(await one('SELECT contact_name, contact_email, contact_phone FROM core.supplier_records WHERE org_id = $1', [orbit])).toEqual({ contact_name: 'Sami Haque', contact_email: 'boss@orbit.test', contact_phone: '+880 1700' })
    expect((await one('SELECT status FROM core.organizations WHERE id = $1', [late])).status).toBe('active')
  })
  it('ends supplier access and leaves partners signed in', async () => {
    for (const t of ['sessions', 'memberships']) expect((await owner.pool.query(`SELECT o.kind FROM core.${t} x JOIN core.organizations o ON o.id = x.org_id`)).rows).toEqual([{ kind: 'partner' }])
  })
  it('moves open work to the desk and accepts submitted offers', async () => {
    expect((await owner.pool.query(`SELECT kind, org_id, status FROM core.tasks ORDER BY kind`)).rows).toEqual([{ kind: 'deliver', org_id: null, status: 'open' }, { kind: 'review_content', org_id: null, status: 'done' }])
    expect((await one('SELECT status FROM core.supplier_offers')).status).toBe('approved')
  })
})
