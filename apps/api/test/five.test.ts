import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { portalLink } from '../src/customers/links.ts'
import { OutboxService } from '../src/outbox/outbox.service.ts'
import { Harness, type Json } from './harness.ts'

describe('earnings, levels, survey, alerts and test keys', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params)) as Promise<any[]>
  let product: Awaited<ReturnType<Harness['product']>>, partner: Awaited<ReturnType<Harness['partnerFor']>>, sale: { orderId: string; customerToken: string }
  beforeAll(async () => {
    await h.start('partner_platform_test_five')
    product = await h.product()
    partner = await h.partnerFor(product.id)
    sale = await h.win(await h.deal(partner, product.id))
    await h.pay(sale.customerToken)
  })
  afterAll(() => h.stop())
  afterEach(() => vi.unstubAllGlobals())

  it('US-233 estimates what the same sale really paid', async () => {
    const [i] = await sql(`SELECT base_minor::int AS base FROM core.invoices WHERE order_id = $1`, [sale.orderId])
    const [paid] = await sql(`SELECT sum(amount_minor)::int AS earned FROM core.payables WHERE org_id = $1`, [partner.id])
    const e = await partner.ok('GET', `/partner/products/${product.id}/estimate?sale=${i.base / 100}`)
    expect(Number(e.totalMinor)).toBe(paid.earned)
    const year = await partner.ok('GET', `/partner/products/${product.id}/estimate?sale=${i.base / 100}&payments=12`)
    expect(year.payments.length).toBeGreaterThanOrEqual(1)
  })

  it('US-234 raises a level by paid sales, gives its benefit and leaves commission alone', async () => {
    const before = await sql(`SELECT id, amount_minor FROM core.payables ORDER BY id`)
    expect((await partner.ok('GET', '/partner/level')).level.name).toBe('Member')
    await h.admin.ok('PUT', '/desk/levels', { levels: [{ name: 'Member', minSales: 0, benefit: 'Sell' }, { name: 'Silver', minSales: 1, benefit: 'Answered first', prioritySupport: true }] })
    expect((await partner.ok('GET', '/partner/level')).level).toMatchObject({ name: 'Silver', sales: 1 })
    await partner.ok('POST', '/account/tickets', { kind: 'support', subject: 'A question', body: 'How do I share a flyer?', priority: 'normal' })
    expect((await sql(`SELECT priority FROM core.tickets ORDER BY created_at DESC LIMIT 1`))[0].priority).toBe('high')
    expect(await sql(`SELECT id, amount_minor FROM core.payables ORDER BY id`)).toEqual(before)
  })

  it('US-237 turns a low recommendation score into a task', async () => {
    const [o] = await sql(`UPDATE core.orders SET delivered_at = now() WHERE id = $1 RETURNING customer_id`, [sale.orderId])
    const token = (await h.db.system((tx) => portalLink(tx, o.customer_id, partner.id, h.now))).split('/c/')[1]
    const path = `/portal/${token}/orders/${sale.orderId}/recommend`
    expect((await h.call('POST', path, { score: 4, comment: 'Setup took too long' })).status).toBe(204)
    expect((await h.call('POST', path, { score: 9 })).status).toBe(422)
    expect((await sql(`SELECT title FROM core.tasks WHERE kind = 'low_score'`))[0].title).toContain('4 out of 10')
    expect((await h.admin.ok('GET', '/desk/levels')).recommend).toMatchObject({ answers: 1, would_not: 1 })
  })

  it('US-209 sends an alert with no text in it and says which page to open', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc'
    await partner.no('POST', '/push/subscribe', { endpoint: 'https://example.com/steal' })
    await partner.ok('POST', '/push/subscribe', { endpoint })
    await sql(`UPDATE core.outbox SET status = 'sent' WHERE channel = 'push'`)
    await h.win(await h.deal(partner, product.id))
    const calls: Array<{ url: string; init: Json }> = []
    const real = fetch
    vi.stubGlobal('fetch', (url: any, init: any) => (String(url).startsWith('https://fcm.') ? (calls.push({ url: String(url), init }), Promise.resolve(new Response(null, { status: 201 }))) : real(url, init)))
    await h.app.get(OutboxService).deliver()
    expect(calls.length).toBeGreaterThan(0)
    expect(calls[0]!.init.body).toBeUndefined()
    expect(calls[0]!.init.headers.authorization).toMatch(/^vapid t=.+, k=.+/)
    const latest = await partner.ok('POST', '/push/latest', { endpoint })
    expect(latest.path).toMatch(/^\/partner\//)
  })

  it('US-236 keeps a test key away from real records', async () => {
    const [plan] = await sql(`SELECT id FROM core.plans WHERE kind = 'partner' AND api_access LIMIT 1`)
    await sql(`UPDATE core.organizations SET plan_id = $2 WHERE id = $1`, [partner.id, plan.id])
    const { key } = await partner.ok('POST', '/account/api-keys', { name: 'Practice', test: true })
    const count = async () => (await sql(`SELECT (SELECT count(*) FROM core.leads)::int AS leads, (SELECT count(*) FROM core.customers)::int AS customers`))[0]
    const before = await count()
    const lead = { productId: product.id, companyName: 'Practice Ltd', country: 'BD', contactName: 'Test', contactEmail: 't@example.com', requirement: 'Trying it' }
    expect((await h.call('POST', '/test/leads', lead, key)).status).toBe(201)
    expect((await h.call('GET', '/test/leads', undefined, key)).body).toMatchObject({ leads: [{ companyName: 'Practice Ltd' }] })
    expect((await h.call('POST', '/partner/leads', lead, key)).status).toBe(403)
    expect((await h.call('GET', '/partner/products', undefined, key)).status).toBe(403)
    expect(await count()).toEqual(before)
  })
})
