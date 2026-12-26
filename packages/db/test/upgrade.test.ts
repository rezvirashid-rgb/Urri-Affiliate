import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Database, databaseUrls, migrate, recreate } from '../src/index.ts'

/** A database that already holds companies with logins is moved to private supplier records. */
const { admin, app } = databaseUrls('partner_platform_test_upgrade')
let owner: Database
const one = async (sql: string, values: unknown[] = []) => (await owner.pool.query(sql, values)).rows[0]
const MONEY = ['ledger_transactions', 'ledger_entries', 'payables', 'payouts', 'payments', 'invoices', 'orders', 'payout_accounts', 'domain_events', 'users']
const money = async () => Object.fromEntries(await Promise.all(MONEY.map(async (t) => [t, (await owner.pool.query(`SELECT jsonb_strip_nulls(to_jsonb(x) - 'totp_on' - 'backup_codes' - 'is_default' - 'failures' - 'effective_from' - 'delivery_steps' - 'language')::text AS r FROM core.${t} x ORDER BY 1`)).rows])))
let before: Record<string, unknown>, orbit: string, late: string, deal: string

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
  // A deal with internal messages, and the public question it came from.
  const { id: product } = await one(`INSERT INTO core.products (slug, name, summary, description, category_id, brand_mode, workflow_name, workflow, currency, billing) VALUES ('erp', 'ERP', '', '', $1, 'platform', 'x', '[]', 'USD', 'monthly') RETURNING id`, [category])
  const { id: customer } = await one(`INSERT INTO core.customers (name, name_key, country) VALUES ('Shop', 'shop', 'BD') RETURNING id`)
  const { id: policy } = await one(`INSERT INTO core.commission_policies (product_id, version, components) VALUES ($1, 1, '[]') RETURNING id`, [product])
  await one(`INSERT INTO core.agreements (version, body) VALUES (1, 'x')`)
  const ask = (email: string) => one(`INSERT INTO core.enquiries (product_id, partner_org_id, company_name, country, contact_name, contact_email, message) VALUES ($1, $2, 'Shop', 'BD', 'Ana', $3, 'Does it print?') RETURNING id`, [product, partner, email])
  const { id: enquiry } = await ask('ana@shop.test'); await ask('bo@shop.test')
  const { id: lead } = await one(`INSERT INTO core.leads (partner_org_id, created_by, product_id, customer_id, policy_id, agreement_version, company_name, country, contact_name, contact_email, requirement, consent_confirmed, protected_until, enquiry_id) VALUES ($1, $2, $3, $4, $5, 1, 'Shop', 'BD', 'Ana', 'ana@shop.test', '', true, now(), $6) RETURNING id`, [partner, boss, product, customer, policy, enquiry])
  deal = (await one(`INSERT INTO core.opportunities (lead_id, product_id, customer_id, partner_org_id, supplier_org_id, workflow, stage_key, stage_type) VALUES ($1, $2, $3, $4, $5, '[]', 'new', 'open') RETURNING id`, [lead, product, customer, partner, orbit])).id
  await one(`INSERT INTO core.messages (opportunity_id, user_id, org_id, sender_kind, body, status) VALUES ($1, $2, $3, 'partner', 'Internal: slow to pay', 'delivered')`, [deal, boss, partner])
  // Two old demos whose times overlap. They must not stop the upgrade.
  for (const minutes of [30, 45]) await one(`INSERT INTO core.demos (opportunity_id, mode, attendees, focus, status, presenter_id, starts_at, minutes) VALUES ($1, 'online', 'Ana', 'Stock', 'confirmed', $2, '2030-01-07T09:00:00Z', $3)`, [deal, boss, minutes])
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
  it('puts old deal messages into a conversation the customer never sees, and each question into one with them', async () => {
    const all = await owner.pool.query(`SELECT c.kind, c.opportunity_id = $1 AS deal, c.contact_email, m.body, m.sender_kind FROM core.conversations c JOIN core.messages m ON m.conversation_id = c.id ORDER BY c.kind, c.contact_email`, [deal])
    expect(all.rows).toEqual([
      { kind: 'customer', deal: true, contact_email: 'ana@shop.test', body: 'Does it print?', sender_kind: 'customer' },
      { kind: 'customer', deal: null, contact_email: 'bo@shop.test', body: 'Does it print?', sender_kind: 'customer' },
      { kind: 'team', deal: true, contact_email: null, body: 'Internal: slow to pay', sender_kind: 'partner' }])
    expect((await one(`SELECT count(*)::int AS n FROM core.conversations c JOIN core.memberships m ON m.org_id = c.partner_org_id WHERE NOT EXISTS (SELECT 1 FROM core.conversation_reads r WHERE r.conversation_id = c.id AND r.user_id = m.user_id)`)).n).toBe(0)
  })
  it('keeps old demos, gives each its own link, and refuses new overlaps', async () => {
    const { rows } = await owner.pool.query(`SELECT kind, status, manage_key FROM core.demos`)
    expect(rows.map((d) => [d.kind, d.status])).toEqual([['demo', 'confirmed'], ['demo', 'confirmed']])
    expect(new Set(rows.map((d) => d.manage_key)).size).toBe(2)
    const again = () => one(`INSERT INTO core.demos (kind, contact_email, mode, attendees, focus, status, presenter_id, starts_at, minutes) SELECT 'call', 'x@x.test', 'phone', '', '', 'confirmed', id, '2031-01-07T09:00:00Z', 30 FROM core.users LIMIT 1`)
    await again(); await expect(again()).rejects.toThrow(/one_meeting_at_a_time/)
  })
  it('moves open work to the desk and accepts submitted offers', async () => {
    expect((await owner.pool.query(`SELECT kind, org_id, status FROM core.tasks ORDER BY kind`)).rows).toEqual([{ kind: 'deliver', org_id: null, status: 'open' }, { kind: 'review_content', org_id: null, status: 'done' }])
    expect((await one('SELECT status FROM core.supplier_offers')).status).toBe('approved')
  })
})
