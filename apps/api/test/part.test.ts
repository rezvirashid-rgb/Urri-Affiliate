import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bookFaults } from '../src/billing/books.ts'
import { portalLink } from '../src/customers/links.ts'
import { Harness, type Json } from './harness.ts'

describe('adding users part-way through a period', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params)) as Promise<any[]>
  beforeAll(() => h.start('partner_platform_test_part'))
  afterAll(() => h.stop())

  it('US-211 and US-229 shows the price first, bills the days used, then joins the same billing dates', async () => {
    const product = await h.product()
    const partner = await h.partnerFor(product.id)
    const sale = await h.win(await h.deal(partner, product.id))
    await h.pay(sale.customerToken)
    const [first] = await sql(`SELECT o.billing, i.base_minor::int AS base, o.quantity, o.starts_at FROM core.orders o JOIN core.invoices i ON i.order_id = o.id WHERE o.id = $1`, [sale.orderId])
    expect(first.billing).not.toBe('one_time')
    h.now = new Date(first.starts_at.getTime() + 10 * 86_400_000)
    const [o] = await sql(`SELECT customer_id FROM core.orders WHERE id = $1`, [sale.orderId])
    const token = (await h.db.system((tx) => portalLink(tx, o.customer_id, partner.id, h.now))).split('/c/')[1]
    const path = `/portal/${token}/orders/${sale.orderId}/more`
    const answer = await h.call('POST', `${path}/price`, { quantity: first.quantity })
    expect(answer.status, answer.text).toBe(200)
    const price = answer.body as Json
    expect(price.text).toMatch(/now, for \d+ of \d+ days/)
    expect((await h.call('POST', path, { quantity: first.quantity, expected: '1' })).status).toBe(422)
    expect((await h.call('POST', path, { quantity: first.quantity, expected: price.amount })).status).toBe(204)
    const [added] = await sql(`SELECT o.id, o.part_days, o.period_days, i.base_minor::int AS base, i.total_minor::text AS total, i.lines::text AS lines FROM core.orders o JOIN core.invoices i ON i.order_id = o.id WHERE o.added_to = $1`, [sale.orderId])
    expect(added.total).toBe(price.amount)
    expect(added.base).toBe(Math.round((first.base * added.part_days) / added.period_days))
    expect(added.lines).toContain(`charged for ${added.part_days} of ${added.period_days} days`)

    h.now = new Date(first.starts_at.getTime() + 40 * 86_400_000)
    await h.sweep()
    const next = await sql(`SELECT order_id, base_minor::int AS base, created_at FROM core.invoices WHERE period_no = 2 AND order_id = ANY ($1)`, [[sale.orderId, added.id]])
    expect(next).toHaveLength(2)
    expect(next[0].created_at).toEqual(next[1].created_at)
    expect(next.find((i) => i.order_id === added.id).base).toBe(first.base)
    expect(await h.db.system(bookFaults)).toEqual([])
  })
})

describe('putting an add-on on a running subscription', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params)) as Promise<any[]>
  beforeAll(() => h.start('partner_platform_test_part_addon'))
  afterAll(() => h.stop())

  it('charges the days left now and keeps the agreed price at renewal', async () => {
    const product = await h.product()
    const partner = await h.partnerFor(product.id)
    const sale = await h.win(await h.deal(partner, product.id))
    await h.pay(sale.customerToken)
    const [o] = await sql(`SELECT * FROM core.orders WHERE id = $1`, [sale.orderId])
    const [option] = await sql(`INSERT INTO core.product_options (product_id, name, unit_price_minor, unit_net_minor, recurring) VALUES ($1, 'Reporting pack', 1000, 400, true) RETURNING id`, [o.product_id])
    h.now = new Date(o.starts_at.getTime())
    const [customer] = await sql(`SELECT customer_id FROM core.orders WHERE id = $1`, [o.id])
    const token = (await h.db.system((tx) => portalLink(tx, customer.customer_id, partner.id, h.now))).split('/c/')[1]
    const path = `/portal/${token}/orders/${o.id}/more`
    const price = (await h.call('POST', `${path}/price`, { quantity: 2, optionId: option.id })).body as Json
    expect((await h.call('POST', path, { quantity: 2, optionId: option.id, expected: price.amount })).status).toBe(204)
    await sql(`UPDATE core.product_options SET unit_price_minor = 9999 WHERE id = $1`, [option.id])
    h.now = new Date(o.starts_at.getTime() + 33 * 86_400_000)
    await h.sweep()
    const bills = await sql(`SELECT i.base_minor::int AS base FROM core.orders x JOIN core.invoices i ON i.order_id = x.id WHERE x.added_to = $1 ORDER BY i.period_no`, [o.id])
    expect(bills.map((b) => b.base)).toEqual([2000, 2000])
  })
})

describe('adding users to an order that came from a quote', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params)) as Promise<any[]>
  beforeAll(() => h.start('partner_platform_test_part_quote'))
  afterAll(() => h.stop())

  it('keeps the quoted unit price and discount for the new users', async () => {
    const product = await h.product()
    const partner = await h.partnerFor(product.id)
    const sale = await h.win(await h.deal(partner, product.id))
    await h.pay(sale.customerToken)
    const [o] = await sql(`SELECT * FROM core.orders WHERE id = $1`, [sale.orderId])
    const [q] = await sql(`INSERT INTO core.quotes (opportunity_id, version, offer_id, price_version_id, org_id, created_by, lines, currency, discount_bps, subtotal_minor, discount_minor, base_minor, recurring_base_minor, scope, terms, valid_until, status, tax_bps, accepted_at, accepted_name, accepted_hash)
      SELECT $1, 1, $2, $3, m.org_id, m.user_id, $5::jsonb, $4, 1000, 10000, 1000, 9000, 9000, 'Plan', 'Monthly', current_date + 30, 'accepted', 0, now(), 'Hana', 'x' FROM core.memberships m LIMIT 1 RETURNING id`,
      [o.opportunity_id, o.offer_id, o.price_version_id, o.currency, JSON.stringify([{ name: 'Plan', quantity: 2, unitPriceMinor: '5000', unitNetMinor: '2000', recurring: true }])])
    await sql(`UPDATE core.orders SET quote_id = $2, quantity = 2 WHERE id = $1`, [o.id, q.id])
    h.now = new Date(o.starts_at.getTime())
    const [customer] = await sql(`SELECT customer_id FROM core.orders WHERE id = $1`, [o.id])
    const token = (await h.db.system((tx) => portalLink(tx, customer.customer_id, partner.id, h.now))).split('/c/')[1]
    const path = `/portal/${token}/orders/${o.id}/more`
    const price = (await h.call('POST', `${path}/price`, { quantity: 3 })).body as Json
    expect((await h.call('POST', path, { quantity: 3, expected: price.amount })).status).toBe(204)
    const [added] = await sql(`SELECT i.base_minor::int AS base FROM core.orders x JOIN core.invoices i ON i.order_id = x.id WHERE x.added_to = $1`, [o.id])
    expect(added.base).toBe(13500)
  })
})

describe('cancellations and refunds', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params)) as Promise<any[]>
  beforeAll(() => h.start('partner_platform_test_progress'))
  afterAll(() => h.stop())

  it('US-212 shows the customer each step with its date', async () => {
    const product = await h.product()
    const partner = await h.partnerFor(product.id)
    const sale = await h.win(await h.deal(partner, product.id))
    await h.pay(sale.customerToken)
    const [o] = await sql(`SELECT customer_id FROM core.orders WHERE id = $1`, [sale.orderId])
    const token = (await h.db.system((tx) => portalLink(tx, o.customer_id, partner.id, h.now))).split('/c/')[1]
    expect((await h.call('POST', `/portal/${token}/tickets`, { kind: 'cancel', subject: 'Stop', body: 'We are closing.', orderId: sale.orderId })).status).toBeLessThan(300)
    await h.admin.ok('POST', `/desk/orders/${sale.orderId}/cancel`, { reason: 'Asked to stop' })
    const { items } = (await h.call('GET', `/portal/${token}/progress`)).body as Json
    const steps = Object.fromEntries(items[0].steps.map((s: Json) => [s.label, s.at]))
    expect(steps['You asked']).toBeTruthy()
    expect(steps['Order cancelled']).toBeTruthy()
    expect(steps['We answered']).toBeNull()
  })
})
