import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Harness, type Json } from './harness.ts'

describe('helpers for the desk', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params)) as Promise<any[]>
  let product: any, partner: any

  beforeAll(async () => {
    await h.start('partner_platform_test_office')
    product = await h.product()
    partner = await h.partnerFor(product.id)
    await h.win(await h.deal(partner, product.id))
  })
  afterAll(() => h.stop())

  it('searches across records, within what the role may read', async () => {
    const [lead] = await sql(`SELECT company_name FROM core.leads LIMIT 1`)
    const find = async (who = h.admin, q = lead.company_name) => (await who.ok('GET', `/desk/search?q=${encodeURIComponent(q)}`)).results.map((r: Json) => r.what)
    expect(await find()).toEqual(expect.arrayContaining(['Customer', 'Lead', 'Deal', 'Invoice']))
    expect(await find(h.admin, '%%')).toEqual([])
    await sql(`UPDATE core.memberships SET role = 'product_manager' WHERE user_id IN (SELECT user_id FROM core.memberships m JOIN core.organizations o ON o.id = m.org_id WHERE o.kind = 'platform')`)
    expect(await find()).toEqual([])
    await sql(`UPDATE core.memberships SET role = 'admin' WHERE org_id IN (SELECT id FROM core.organizations WHERE kind = 'platform')`)
    expect((await partner.req('GET', '/desk/search?q=ab')).status).toBe(403)
  })

  it('decides several at once, each recorded on its own', async () => {
    const other = await h.product()
    await partner.ok('POST', `/partner/products/${other.id}/apply`, { pitch: 'We sell to this market already.', agreementVersion: 1 })
    const ids = (await sql(`SELECT id FROM core.partnerships WHERE status = 'applied'`)).map((r) => r.id)
    const out = await h.admin.ok('POST', '/desk/partnerships/bulk/decision', { ids: [...ids, '00000000-0000-4000-8000-000000000000'], status: 'approved' })
    expect(out).toMatchObject({ done: ids.length, failed: 1 })
    expect(await sql(`SELECT 1 FROM core.domain_events WHERE type = 'partnership.approved' AND subject_id = ANY ($1)`, [ids])).toHaveLength(ids.length)
  })

  it('puts late decisions at the top and raises one reminder', async () => {
    const other = await h.product()
    await partner.ok('POST', `/partner/products/${other.id}/apply`, { pitch: 'We sell to this market already.', agreementVersion: 1 })
    await sql(`UPDATE core.partnerships SET applied_at = $1 WHERE status = 'applied'`, [h.now])
    expect((await h.admin.ok('GET', '/desk/overdue')).items.filter((i: Json) => i.what === 'Partner application')).toEqual([])
    await h.advance(5)
    await h.sweep()
    await h.sweep()
    expect((await h.admin.ok('GET', '/desk/overdue')).items.map((i: Json) => i.what)).toContain('Partner application')
    expect(await sql(`SELECT 1 FROM core.tasks WHERE kind = 'overdue_approval'`)).toHaveLength(1)
  })
})
