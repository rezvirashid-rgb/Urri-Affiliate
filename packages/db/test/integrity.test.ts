import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Database, databaseUrls, migrate, recreate, type Tx } from '../src/index.ts'

const { admin, app } = databaseUrls('partner_platform_test_db')
let db: Database
const ids: Record<string, string> = {}

beforeAll(async () => {
  await recreate(admin)
  await migrate(admin, app)
  db = new Database(app)
  await db.system(async (tx) => {
    const org = async (kind: string, name: string) => (await tx.row(`INSERT INTO core.organizations (kind, name, country, status) VALUES ($1, $2, 'BD', 'active') RETURNING id`, [kind, name]))!.id
    ids.supplier = await org('supplier', 'Orbit Systems'); ids.partnerA = await org('partner', 'A'); ids.partnerB = await org('partner', 'B')
    ids.entity = (await tx.row(`INSERT INTO core.legal_entities (code, name, currencies) VALUES ('X', 'X', '{USD}') RETURNING id`))!.id
    await tx.rows(`INSERT INTO core.payouts (entity_id, org_id, currency, amount_minor) VALUES ($1, $2, 'USD', 500)`, [ids.entity, ids.partnerA])
    for (const p of ['A', 'B']) {
      ids[`owner${p}`] = (await tx.row(`INSERT INTO core.users (email, name, password_hash) VALUES ($1, $2, 'x') RETURNING id`, [`${p.toLowerCase()}@example.test`, p]))!.id
      await tx.rows(`INSERT INTO core.memberships (user_id, org_id, role) VALUES ($1, $2, 'owner')`, [ids[`owner${p}`], ids[`partner${p}`]])
    }
  })
})
afterAll(() => db.close())

const post = (tx: Tx, amounts: number[]) => tx.rows(
  `WITH t AS (INSERT INTO core.ledger_transactions (entity_id, currency, kind, source_id) VALUES ($1, 'USD', 'payment', gen_random_uuid()) RETURNING id)
   INSERT INTO core.ledger_entries (transaction_id, account, amount_minor) SELECT t.id, 'cash', a FROM t, unnest($2::bigint[]) a`, [ids.entity, amounts])

describe('ledger', () => {
  it('accepts a balanced transaction', async () => { await db.system((tx) => post(tx, [100, -60, -40])) })
  it('refuses an unbalanced one', async () => { await expect(db.system((tx) => post(tx, [100, -99]))).rejects.toThrow(/does not balance/) })
  it('refuses one with no entries', async () => {
    await expect(db.system((tx) => tx.rows(`INSERT INTO core.ledger_transactions (entity_id, currency, kind, source_id) VALUES ($1, 'USD', 'payment', gen_random_uuid())`, [ids.entity]))).rejects.toThrow(/does not balance/)
  })
  it.each(['ledger_entries', 'ledger_transactions', 'domain_events', 'price_versions', 'commission_policies', 'agreements', 'entitlements', 'entitlement_shares', 'payments', 'refunds', 'course_results', 'consents', 'ratings', 'comments'])('%s cannot be edited or deleted by the app', async (t) => {
    const column = { agreements: 'body', domain_events: 'summary', ledger_entries: 'account', consents: 'channel' }[t] ?? (await db.system((tx) => tx.row(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'core' AND table_name = $1 ORDER BY ordinal_position LIMIT 1`, [t])))!.column_name
    await expect(db.system((tx) => tx.rows(`UPDATE core.${t} SET ${column} = ${column}`))).rejects.toThrow(/permission denied/)
    await expect(db.system((tx) => tx.rows(`DELETE FROM core.${t}`))).rejects.toThrow(/permission denied/)
  })
  it('cannot be edited by the database owner either', async () => {
    const owner = new Database(admin)
    await expect(owner.pool.query('UPDATE core.ledger_entries SET amount_minor = 1')).rejects.toThrow(/append-only/)
    await expect(owner.pool.query('DELETE FROM core.ledger_entries')).rejects.toThrow(/append-only/)
    await owner.close()
  })
})

describe('isolation', () => {
  it('outside roles cannot reach any base table', async () => {
    const tables = await db.system((tx) => tx.rows<{ tablename: string }>(`SELECT tablename FROM pg_tables WHERE schemaname = 'core'`))
    expect(tables.length).toBeGreaterThan(25)
    for (const as of ['partner', 'customer'] as const) for (const { tablename } of tables) {
      await expect(db.run({ as, orgId: ids.partnerA! }, (tx) => tx.rows(`SELECT 1 FROM core.${tablename}`)), `${as} ${tablename}`).rejects.toThrow(/permission denied/)
    }
  })
  it('no view shows supplier records, and customers cannot reach partner views', async () => {
    expect(await db.system((tx) => tx.rows(`SELECT 1 FROM pg_namespace WHERE nspname = 'supplier_api'`))).toEqual([])
    await expect(db.run({ as: 'partner', orgId: ids.partnerA! }, (tx) => tx.rows('SELECT * FROM core.supplier_records'))).rejects.toThrow(/permission denied/)
    await expect(db.run({ as: 'customer' }, (tx) => tx.rows('SELECT * FROM partner_api.leads'))).rejects.toThrow(/permission denied/)
  })
  it('a login with no role set can read nothing', async () => { await expect(db.pool.query('SELECT * FROM core.organizations')).rejects.toThrow(/permission denied/) })
  it('one partner cannot see another', async () => {
    const seen = (orgId: string, userId?: string) => db.run({ as: 'partner', orgId, userId }, (tx) => tx.rows('SELECT * FROM partner_api.payouts'))
    expect(await seen(ids.partnerA!, ids.ownerA)).toHaveLength(1)
    expect(await seen(ids.partnerB!, ids.ownerB)).toHaveLength(0)
    // Money is shown to a person with the right role, never to a request that names nobody or somebody else's person.
    expect(await seen(ids.partnerA!)).toHaveLength(0)
    expect(await seen(ids.partnerA!, ids.ownerB)).toHaveLength(0)
  })
  it('row-level security still hides rows after a mistaken grant', async () => {
    const owner = new Database(admin)
    await owner.pool.query('GRANT USAGE ON SCHEMA core TO app_partner; GRANT SELECT ON core.organizations TO app_partner')
    try {
      expect(await db.run({ as: 'partner', orgId: ids.partnerA! }, (tx) => tx.rows('SELECT * FROM core.organizations'))).toEqual([])
    } finally {
      await owner.pool.query('REVOKE SELECT ON core.organizations FROM app_partner; REVOKE USAGE ON SCHEMA core FROM app_partner')
      await owner.close()
    }
  })
  it('no partner or customer view has a column that names supply terms', async () => {
    const owner = new Database(admin)
    const { rows } = await owner.pool.query(`SELECT table_schema || '.' || table_name || '.' || column_name AS c FROM information_schema.columns WHERE table_schema IN ('partner_api', 'customer_api')`)
    await owner.close()
    expect(rows.map((r) => r.c).filter((c: string) => /supplier|offer|net_price|margin|pricing_model|source/.test(c))).toEqual([])
  })
})
