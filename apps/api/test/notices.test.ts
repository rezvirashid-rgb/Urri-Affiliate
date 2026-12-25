import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Harness, type Json } from './harness.ts'

describe('notices, refusals, complaints, documents', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params))
  let product: Awaited<ReturnType<Harness['product']>>
  beforeAll(async () => { await h.start('partner_platform_test_notices'); product = await h.product() })
  afterAll(() => h.stop())

  it('puts a complaint on its product', async () => {
    const partner = await h.org('partner')
    await partner.ok('POST', '/account/tickets', { kind: 'complaint', productId: product.id, subject: 'Slow', body: 'Very slow today' })
    const page = await h.admin.ok('GET', `/desk/products/${product.id}`)
    expect(page.reports.map((r: Json) => r.subject)).toEqual(['Slow'])
  })

  it('names what a role lacks and whom to ask', async () => {
    const partner = await h.org('partner')
    await sql(`UPDATE core.memberships SET role = 'sales' WHERE org_id = $1`, [partner.id])
    expect(await partner.no('GET', '/account/blockers')).toMatch(/does not include "change the account and payout accounts"\. Ask /)
  })

  it('asks for a document by a date, flags it when late and closes it when sent', async () => {
    const partner = await h.org('partner')
    await h.admin.ok('POST', `/desk/organizations/${partner.id}/document-requests`, { label: 'Proof of address', dueOn: h.now.toISOString().slice(0, 10) })
    expect(await partner.ok('GET', '/account/document-requests')).toMatchObject([{ label: 'Proof of address', late: false }])
    h.advance(2)
    await h.sweep()
    expect(await sql(`SELECT 1 FROM core.tasks WHERE kind = 'late_document'`)).toHaveLength(1)
    await partner.ok('POST', '/account/verification', { label: 'Proof of address', mime: 'application/pdf', data: Buffer.from('%PDF-1.4').toString('base64') })
    expect(await partner.ok('GET', '/account/document-requests')).toEqual([])
  })

  it('flags a late setup step to the team and the partner', async () => {
    const own = await h.product(), partner = await h.partnerFor(own.id)
    await sql(`UPDATE core.products SET onboarding = ARRAY['Set up the account'] WHERE id = $1`, [own.id])
    const deal = await h.deal(partner, own.id)
    await h.win(deal)
    expect((await partner.ok('GET', `/partner/deals/${deal}`)).steps[0]).toMatchObject({ title: 'Set up the account', done_at: null })
    h.advance(30)
    await h.sweep(); await h.sweep()
    expect(await sql(`SELECT 1 FROM core.tasks WHERE kind = 'late_delivery'`)).toHaveLength(1)
    expect(await sql(`SELECT 1 FROM core.notifications WHERE title LIKE 'Setup is late%'`)).toHaveLength(1)
  })
})
