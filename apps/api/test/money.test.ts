import { bookFaults } from '../src/billing/books.ts'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Harness, type Json } from './harness.ts'

const h = new Harness()
beforeAll(() => h.start('partner_platform_test_money'))
afterEach(() => h.checkBooks())
afterAll(() => h.stop())

const sum = (rows: Json[], pick = (r: Json) => r.amount_minor) => rows.reduce((a, r) => a + BigInt(pick(r)), 0n)
const lastInvoice = async (deal: string) => (await h.admin.ok('GET', `/desk/deals/${deal}`)).invoices[0]
const oneTime = { offer: { billing: 'one_time' }, product: { commission: [{ key: 'sale', kind: 'percent', rateBps: 1000, triggers: ['first_sale', 'upsell'] }] } }

describe('36-month subscription at $1,000 and 10%', () => {
  it('pays the partner exactly $3,600, through a policy change and a supplier change', async () => {
    const { id: product, supplier } = await h.product()
    const partner = await h.partnerFor(product)
    const deal = await h.deal(partner, product)
    const { orderId, customerToken } = await h.win(deal)
    await h.pay(customerToken)
    await h.admin.ok('POST', `/desk/orders/${orderId}/delivered`, {})
    const backup = await h.supplier({ name: 'Vega Cloudworks', website: 'vegacw.example' })

    const start = h.now
    for (let m = 1; m < 36; m++) {
      if (m === 12) await h.admin.ok('PUT', `/desk/products/${product}/commission`, { commission: [{ key: 'lifetime', kind: 'percent', rateBps: 300, triggers: ['first_sale', 'recurring'], maxPeriods: 6 }] })
      if (m === 18) await h.admin.ok('PUT', `/desk/products/${product}/supplier`, { offerId: await h.offer(backup, { title: 'Vega Suite', description: 'x', netPrice: '700' }), moveExisting: true, reason: 'Original supplier closed' })
      h.now = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + m, start.getUTCDate(), 9))
      await h.sweep()
      await h.pay(customerToken)
    }
    h.advance(31)
    await h.db.system((tx) => tx.rows(`UPDATE core.orders SET status = 'completed' WHERE id = $1`, [orderId]))
    await h.payout()

    const mine = await partner.ok('GET', '/partner/earnings')
    expect((await partner.ok('GET', '/partner/home')).earnings.length).toBeGreaterThan(0)
    expect((await partner.ok('GET', '/partner/home?from=2000-01-01&to=2000-01-31')).earnings).toEqual([])
    expect(mine.items).toHaveLength(36)
    expect(mine.totals).toEqual([{ currency: 'USD', waiting: '0', payable: '0', paid: '360000', on_hold: '0' }])
    expect(sum((await supplier.detail()).purchases)).toBe(75_000n * 18n)
    expect(sum((await backup.detail()).purchases)).toBe(70_000n * 18n)
    expect(await h.owed(partner.id)).toEqual({ held: 0n, released: 0n })

    // A new customer gets the new terms.
    const later = await h.win(await h.deal(partner, product))
    await h.pay(later.customerToken)
    expect((await partner.ok('GET', '/partner/earnings')).items[0].amount_minor).toBe('3000')
  })
})

describe('division of a payment', () => {
  it('net price: 750 / 100 / 150, with tax set aside and the gateway fee booked', async () => {
    const { id, supplier } = await h.product(oneTime)
    const partner = await h.partnerFor(id)
    const deal = await h.deal(partner, id)
    const { customerToken } = await h.win(deal, { taxBps: 1500 })
    await h.pay(customerToken)
    expect((await supplier.detail()).purchases[0].amount_minor).toBe('75000')
    expect((await partner.ok('GET', '/partner/earnings')).items[0].amount_minor).toBe('10000')
    const inv = await lastInvoice(deal)
    const real = await h.db.system((tx) => tx.rows(`SELECT l.account, sum(l.amount_minor)::bigint AS amount FROM core.ledger_entries l JOIN core.ledger_transactions t ON t.id = l.transaction_id JOIN core.payments p ON p.id = t.source_id WHERE p.invoice_id = $1 GROUP BY l.account`, [inv.id]))
    expect(Object.fromEntries(real.map((e) => [e.account, e.amount]))).toEqual({ cash: 115_000n - 3_335n, tax_payable: -15_000n, supplier_held: -75_000n, partner_held: -10_000n, platform_margin: -15_000n, gateway_fees: 3_335n })
  })
  it('company sets the price: 750 / 150 / 100', async () => {
    const { id, supplier } = await h.product({ offer: { billing: 'one_time', pricingModel: 'share', netPrice: undefined, listPrice: '1000', totalCommissionBps: 2500 }, product: { price: undefined, commission: [{ key: 'sale', kind: 'percent', rateBps: 1500, triggers: ['first_sale'] }] } })
    const partner = await h.partnerFor(id)
    const deal = await h.deal(partner, id)
    await h.pay((await h.win(deal)).customerToken)
    expect((await supplier.detail()).purchases[0].amount_minor).toBe('75000')
    expect((await partner.ok('GET', '/partner/earnings')).items[0].amount_minor).toBe('15000')
  })
  it('pays a percentage that grows: 10% up to 400, 12% above it', async () => {
    const { id } = await h.product({ ...oneTime, product: { commission: [{ key: 'sale', kind: 'tiered', rateBps: 1000, tiers: [{ from: '400', rateBps: 1200 }], triggers: ['first_sale'] }] } })
    const partner = await h.partnerFor(id)
    await h.pay((await h.win(await h.deal(partner, id))).customerToken)
    expect((await partner.ok('GET', '/partner/earnings')).items[0].amount_minor).toBe('11200')
    expect(await h.admin.no('PUT', `/desk/products/${id}/commission`, { commission: [{ key: 'sale', kind: 'tiered', rateBps: 1000, tiers: [{ from: '900', rateBps: 1200 }, { from: '400', rateBps: 1300 }], triggers: ['first_sale'] }] })).toMatch(/ascending/)
  })
  it('splits between contributing partners and fixes the split at the win', async () => {
    const { id } = await h.product(oneTime)
    const [a, b, c] = [await h.partnerFor(id), await h.org('partner'), await h.org('partner')]
    const deal = await h.deal(a, id)
    const shares = [{ partnerOrgId: a.id, role: 'Introduced', shareBps: 6000 }, { partnerOrgId: b.id, role: 'Demo', shareBps: 2000 }, { partnerOrgId: c.id, role: 'Closed', shareBps: 2000 }]
    expect(await h.admin.no('PUT', `/desk/deals/${deal}/shares`, { shares: shares.slice(0, 2), reason: 'x' })).toMatch(/100%/)
    await h.admin.ok('PUT', `/desk/deals/${deal}/shares`, { shares, reason: 'Agreed by all three' })
    const { customerToken } = await h.win(deal)
    expect(await h.admin.no('PUT', `/desk/deals/${deal}/shares`, { shares: [{ ...shares[0], shareBps: 10_000 }], reason: 'x' })).toMatch(/fixed/)
    await h.pay(customerToken)
    expect(await Promise.all([a, b, c].map(async (p) => (await p.ok('GET', '/partner/earnings')).items[0].amount_minor))).toEqual(['6000', '2000', '2000'])
  })
  it('pays an upsell under the original entitlement', async () => {
    const { id } = await h.product(oneTime)
    const partner = await h.partnerFor(id)
    const deal = await h.deal(partner, id)
    await h.pay((await h.win(deal)).customerToken)
    const more = await h.admin.ok('POST', `/desk/deals/${deal}/orders`, { productId: id, kind: 'upsell', quantity: 3, taxBps: 0 })
    await h.pay(more.customerToken)
    expect((await partner.ok('GET', '/partner/earnings')).items.map((i: Json) => i.amount_minor).sort()).toEqual(['10000', '30000'])
  })
})

describe('release and payout', () => {
  it('waits for delivery, then for the refund hold', async () => {
    const { id } = await h.product(oneTime)
    const partner = await h.partnerFor(id)
    const { orderId, customerToken } = await h.win(await h.deal(partner, id))
    const status = async () => { await h.sweep(); return (await partner.ok('GET', '/partner/earnings')).items[0].status }
    expect(await h.admin.no('POST', `/desk/orders/${orderId}/delivered`, {})).toMatch(/payment/)
    await h.pay(customerToken)
    h.advance(60)
    expect(await status()).toBe('pending')
    await h.admin.ok('POST', `/desk/orders/${orderId}/delivered`, {})
    expect(await status()).toBe('payable')

    const second = await h.win(await h.deal(partner, id))
    await h.pay(second.customerToken)
    await h.admin.ok('POST', `/desk/orders/${second.orderId}/delivered`, {})
    h.advance(29)
    expect(await status()).toBe('approved')
    h.advance(1)
    expect(await status()).toBe('payable')
    await h.payout()
    expect(await status()).toBe('paid')
  })
  it('returns the money to payable when a payout fails', async () => {
    const { id } = await h.product(oneTime)
    const partner = await h.partnerFor(id)
    const { orderId, customerToken } = await h.win(await h.deal(partner, id))
    await h.pay(customerToken)
    await h.admin.ok('POST', `/desk/orders/${orderId}/delivered`, {})
    h.advance(31); await h.sweep()
    await h.admin.ok('POST', '/desk/payouts', {})
    const p = (await h.admin.ok('GET', '/desk/money')).payouts.find((x: Json) => x.org_id === partner.id)
    await h.admin.ok('POST', `/desk/payouts/${p.id}/settle`, { status: 'failed', note: 'Wrong account number' })
    expect((await partner.ok('GET', '/partner/earnings')).totals[0]).toMatchObject({ payable: '10000', paid: '0' })
    await h.payout()
    expect((await partner.ok('GET', '/partner/earnings')).totals[0]).toMatchObject({ payable: '0', paid: '10000' })
    expect(await h.admin.no('POST', `/desk/payouts/${p.id}/settle`, { status: 'paid', bankReference: 'x' })).toMatch(/already/)
  })
  it('keeps a held amount out of payouts until it is resumed', async () => {
    const { id } = await h.product(oneTime)
    const partner = await h.partnerFor(id)
    const deal = await h.deal(partner, id)
    const { orderId, customerToken } = await h.win(deal)
    await h.pay(customerToken)
    await h.admin.ok('POST', `/desk/orders/${orderId}/delivered`, {})
    const y = (await h.admin.ok('GET', `/desk/deals/${deal}`)).payables.find((x: Json) => x.kind === 'commission')
    await h.admin.ok('POST', `/desk/payables/${y.id}/hold`, { status: 'on_hold', reason: 'Checking a complaint' })
    h.advance(31); await h.payout()
    expect((await partner.ok('GET', '/partner/earnings')).totals[0]).toMatchObject({ on_hold: '10000', paid: '0' })
    await h.admin.ok('POST', `/desk/payables/${y.id}/hold`, { status: 'resume', reason: 'Resolved' })
    await h.payout()
    expect((await partner.ok('GET', '/partner/earnings')).totals[0]).toMatchObject({ on_hold: '0', paid: '10000' })
  })
})

describe('refunds', () => {
  const paidOrder = async () => {
    const { id, supplier } = await h.product(oneTime)
    const partner = await h.partnerFor(id)
    const deal = await h.deal(partner, id)
    const { orderId, customerToken } = await h.win(deal)
    await h.pay(customerToken)
    await h.admin.ok('POST', `/desk/orders/${orderId}/delivered`, {})
    return { product: id, supplier, partner, deal, invoice: (await lastInvoice(deal)).id as string }
  }
  const refund = (invoice: string, amount: string) => h.admin.ok('POST', `/desk/invoices/${invoice}/refund`, { amount, reason: 'Customer request' })

  it('before payout: a full refund cancels every share', async () => {
    const o = await paidOrder()
    await refund(o.invoice, '1000')
    h.advance(31); await h.payout()
    expect((await o.partner.ok('GET', '/partner/earnings')).totals[0]).toEqual({ currency: 'USD', waiting: '0', payable: '0', paid: '0', on_hold: '0' })
    expect(await h.owed(o.partner.id)).toEqual({ held: 0n, released: 0n })
    expect(await h.admin.no('POST', `/desk/invoices/${o.invoice}/refund`, { amount: '1', reason: 'x' })).toMatch(/Only a paid/)
  })
  it('before payout: partial refunds reduce each share in proportion', async () => {
    const o = await paidOrder()
    await refund(o.invoice, '333.33'); await refund(o.invoice, '166.67')
    const notices = await h.db.system((tx) => tx.rows(`SELECT n.title FROM core.notifications n JOIN core.memberships m ON m.user_id = n.user_id WHERE m.org_id = $1 AND n.title LIKE 'A refund changed%' ORDER BY n.created_at`, [o.partner.id]))
    expect(notices.map((n) => n.title.replace(/^.*?: /, ''))).toEqual(['it was USD 100.00, it is now USD 66.67', 'it was USD 66.67, it is now USD 50.00'])
    h.advance(31); await h.payout()
    expect((await o.partner.ok('GET', '/partner/earnings')).totals[0].paid).toBe('5000')
    expect((await o.supplier.detail()).supplier.money.USD.paid).toBe('37500')
    expect(await h.admin.no('POST', `/desk/invoices/${o.invoice}/refund`, { amount: '500.01', reason: 'x' })).toMatch(/more than/)
  })
  it('after payout: the amount comes off the next payout for both sides', async () => {
    const o = await paidOrder()
    h.advance(31); await h.payout()
    await refund(o.invoice, '1000')
    expect(await h.owed(o.partner.id)).toEqual({ held: 0n, released: -10_000n })
    expect(await h.payout()).toEqual({ created: 0, carriedForward: 2 })
    const seen = await o.partner.ok('GET', '/partner/earnings')
    expect(seen.totals[0].payable).toBe('-10000')
    expect(seen.items.find((e: Json) => e.amount_minor === '-10000')).toMatchObject({ explanation: 'Customer refund', opportunity_id: o.deal, status: 'payable' })

    const next = await h.win(await h.deal(o.partner, o.product), { quantity: 3 })
    await h.pay(next.customerToken)
    await h.admin.ok('POST', `/desk/orders/${next.orderId}/delivered`, {})
    h.advance(31); await h.payout()
    const payouts = (x: Json) => x.payouts.map((p: Json) => p.amount_minor)
    expect(payouts(await o.partner.ok('GET', '/partner/earnings'))).toEqual(['20000', '10000'])
    expect(payouts(await o.supplier.detail())).toEqual(['150000', '75000'])
    expect(await h.owed(o.partner.id)).toEqual({ held: 0n, released: 0n })
  })
})

describe('payment notifications', () => {
  const notify = (body: object, signature?: string) => {
    const raw = JSON.stringify(body)
    return h.call('POST', '/webhooks/test', raw, undefined, { 'x-signature': signature ?? h.provider.sign(raw) })
  }
  const openInvoice = async () => {
    const { id } = await h.product(oneTime)
    const partner = await h.partnerFor(id)
    const deal = await h.deal(partner, id)
    const w = await h.win(deal)
    return { partner, deal, ...w, invoice: (await lastInvoice(deal)).id as string }
  }
  it('twenty copies at the same moment count once', async () => {
    const { partner, invoice } = await openInvoice()
    const body = { id: 'evt_same', invoiceId: invoice, currency: 'USD', amountMinor: '100000', feeMinor: '2900' }
    const replies = await Promise.all(Array.from({ length: 20 }, () => notify(body)))
    expect(replies.map((r) => r.body.result).sort()).toEqual([...Array(19).fill('already_recorded'), 'applied'])
    expect((await partner.ok('GET', '/partner/earnings')).items).toHaveLength(1)
  })
  it('a second real payment is kept as customer credit, not lost or paid out', async () => {
    const { partner, invoice } = await openInvoice()
    const body = (id: string) => ({ id, invoiceId: invoice, currency: 'USD', amountMinor: '100000', feeMinor: '0' })
    expect((await notify(body('first'))).body.result).toBe('applied')
    expect((await notify(body('second'))).body.result).toBe('held_as_credit')
    expect((await partner.ok('GET', '/partner/earnings')).items).toHaveLength(1)
    expect((await h.admin.ok('GET', '/desk/home')).tasks.some((t: Json) => t.kind === 'customer_credit')).toBe(true)
  })
  it('refuses a forged signature, a wrong amount and a wrong currency', async () => {
    const { invoice } = await openInvoice()
    const body = { id: 'x1', invoiceId: invoice, currency: 'USD', amountMinor: '100000', feeMinor: '0' }
    expect((await notify(body, 'ab'.repeat(32))).status).toBe(401)
    expect((await notify({ ...body, amountMinor: '99999' })).status).toBe(422)
    expect((await notify({ ...body, currency: 'EUR' })).status).toBe(422)
    expect((await h.admin.ok('GET', '/desk/money')).invoices.find((i: Json) => i.id === invoice).status).toBe('open')
  })
})

describe('pricing and entities', () => {
  it('blocks a price below the minimum margin unless finance gives a reason', async () => {
    const { id } = await h.product()
    expect(await h.admin.no('PUT', `/desk/products/${id}/price`, { price: '860' })).toMatch(/Margin too low/)
    await h.admin.ok('PUT', `/desk/products/${id}/price`, { price: '860', overrideReason: 'Launch offer approved' })
  })
  it('sells to Bangladesh in BDT from the local entity and elsewhere from the other', async () => {
    const usd = await h.product(oneTime)
    const bdt = await h.product({ ...oneTime, offer: { ...oneTime.offer, currency: 'BDT', netPrice: '75000' }, product: { ...oneTime.product, price: '100000' } })
    const partner = await h.partnerFor(usd.id, bdt.id)
    expect(await partner.no('POST', '/partner/leads', h.lead(usd.id, { country: 'BD' }))).toMatch(/priced in USD/)
    const local = await h.deal(partner, bdt.id, { country: 'BD' })
    await h.pay((await h.win(local)).customerToken)
    expect((await h.admin.ok('GET', `/desk/deals/${local}`)).orders[0].entity_name).toBe('Platform Bangladesh')
    const mine = (await partner.ok('GET', '/partner/earnings')).totals
    expect(mine).toEqual([expect.objectContaining({ currency: 'BDT', waiting: '1000000' })])
  })
  it('opens a bypass check when a customer cancels or stops renewing', async () => {
    const { id } = await h.product()
    const partner = await h.partnerFor(id)
    const { orderId, customerToken } = await h.win(await h.deal(partner, id))
    await h.pay(customerToken)
    h.advance(45); await h.sweep()
    const checks = async () => (await h.admin.ok('GET', '/desk/home')).tasks.filter((t: Json) => t.kind === 'bypass_check').length
    const before = await checks()
    expect(before).toBeGreaterThan(0)
    await h.pay(customerToken)
    expect(await checks(), 'paying the renewal closes its check').toBe(before - 1)
    await h.admin.ok('POST', `/desk/orders/${orderId}/cancel`, { reason: 'Customer left' })
    expect(await checks()).toBe(before)
  })

  it('a withdrawal can be followed and cancelled, goes to the default account, and cancelling leaves the books untouched', async () => {
    await h.admin.ok('PUT', '/desk/settings', { key: 'payout_needs_account', value: 1 })
    const { id } = await h.product(oneTime)
    const partner = await h.partnerFor(id)
    await partner.ok('PUT', '/account/payout-schedule', { schedule: 'on_request' })
    const bank = (n: string) => ({ method: 'bank', holder: 'P', institution: `Bank ${n}`, country: 'US', accountNumber: `1234567${n}00` })
    const confirm = async (n: string) => {
      await partner.ok('POST', '/account/payout-accounts', bank(n))
      const a = (await partner.ok('GET', '/account')).payoutAccounts.find((x: Json) => x.institution === `Bank ${n}`)
      await h.admin.ok('POST', `/desk/payout-accounts/${a.id}/decision`, { status: 'verified' })
      return a.id as string
    }
    const first = await confirm('1'), second = await confirm('2')
    const view = () => partner.ok('GET', '/partner/earnings')
    expect((await view()).accounts.map((a: Json) => [a.id, a.is_default])).toEqual([[first, true], [second, false]])
    expect(await partner.no('DELETE', `/account/payout-accounts/${first}`)).toMatch(/default/)

    const { orderId, customerToken } = await h.win(await h.deal(partner, id))
    await h.pay(customerToken)
    await h.admin.ok('POST', `/desk/orders/${orderId}/delivered`, {})
    h.advance(31); await h.sweep()
    const before = await h.owed(partner.id)
    await partner.ok('POST', '/account/payout-requests', { currency: 'USD' })
    expect(await partner.no('POST', '/account/payout-requests', { currency: 'USD' })).toMatch(/already/)
    let [w] = (await view()).withdrawals
    expect(w).toMatchObject({ state: 'requested', amount_minor: '10000', institution: 'Bank 1' })
    await partner.ok('DELETE', `/account/payout-requests/${w.id}`)
    expect(await h.owed(partner.id)).toEqual(before)
    expect((await view()).withdrawals[0].state).toBe('cancelled')
    expect((await h.admin.ok('POST', '/desk/payouts', {})).created).toBe(0)

    await partner.ok('POST', '/account/payout-requests', { currency: 'USD', accountId: second })
    await h.admin.ok('POST', '/desk/payouts', {})
    ;[w] = (await view()).withdrawals
    expect(w).toMatchObject({ state: 'processing', institution: 'Bank 2' })
    expect(await partner.no('DELETE', `/account/payout-requests/${w.id}`)).toMatch(/processed/)
    const payout = (await h.admin.ok('GET', '/desk/money')).payouts.find((x: Json) => x.org_id === partner.id && x.status === 'processing')
    await h.admin.ok('POST', `/desk/payouts/${payout.id}/settle`, { status: 'failed', note: 'Account closed' })
    expect((await view()).withdrawals[0]).toMatchObject({ state: 'failed', failure_reason: 'Account closed' })
    await h.checkBooks()
    await h.admin.ok('PUT', '/desk/settings', { key: 'payout_needs_account', value: 0 })
  })

  it('a change set for a later day is announced now and applies only from that day, and notices follow the person\'s settings', async () => {
    const { id } = await h.product(oneTime)
    const partner = await h.partnerFor(id)
    const mine = async () => (await partner.ok('GET', '/partner/products')).products.find((x: Json) => x.id === id)
    const old = (await mine()).price_minor
    await h.admin.ok('PUT', `/desk/products/${id}/price`, { price: '2000', from: '2099-01-01' })
    expect(await mine()).toMatchObject({ price_minor: old, price_changes_on: expect.stringMatching(/^2099-01-01/), next_price_minor: '200000' })
    const titles = async () => (await partner.ok('GET', '/auth/notifications')).map((n: Json) => n.title).join(' | ')
    expect(await titles()).toMatch(/changes on 2099-01-01/)
    expect(await h.admin.no('PUT', `/desk/products/${id}/commission`, { commission: [{ key: 'k', kind: 'percent', rateBps: 500, triggers: ['first_sale'] }] })).toMatch(/starts on/)
    await partner.ok('PUT', '/auth/notification-settings', { category: 'products', email: true })
    await h.admin.ok('PUT', `/desk/products/${id}/availability`, { availability: 'paused' })
    expect(await titles()).not.toMatch(/paused/i)
  })

  it('a withdrawal below the smallest amount for its currency is refused with that amount', async () => {
    const { id } = await h.product(oneTime)
    const partner = await h.partnerFor(id)
    await partner.ok('PUT', '/account/payout-schedule', { schedule: 'on_request' })
    const { orderId, customerToken } = await h.win(await h.deal(partner, id))
    await h.pay(customerToken)
    await h.admin.ok('POST', `/desk/orders/${orderId}/delivered`, {})
    h.advance(31); await h.sweep()
    await h.db.system((tx) => tx.rows(`UPDATE core.currency_rules SET min_payout_minor = 1000000 WHERE currency = 'USD'`))
    expect((await partner.ok('GET', '/partner/earnings')).ready[0]).toMatchObject({ amount_minor: '10000', minimum_minor: '1000000' })
    expect(await partner.no('POST', '/account/payout-requests', { currency: 'USD' })).toMatch(/smallest withdrawal/)
    await h.db.system((tx) => tx.rows(`UPDATE core.currency_rules SET min_payout_minor = 1000 WHERE currency = 'USD'`))
    await partner.ok('POST', '/account/tickets', { kind: 'complaint', subject: 'Problem with the product', body: 'It does not print.' })
  })
})

describe('recovery after a fraud check', () => {
  const h = new Harness()
  beforeAll(async () => { await h.start('partner_platform_test_recovery') })
  afterAll(() => h.stop())

  it('takes paid commission back once, shows why, and keeps the books', async () => {
    const product = await h.product(), partner = await h.partnerFor(product.id)
    const deal = await h.deal(partner, product.id), { orderId, customerToken } = await h.win(deal)
    await h.pay(customerToken)
    await h.admin.ok('POST', `/desk/orders/${orderId}/delivered`, {})
    h.advance(31); await h.payout()
    const { id } = await h.admin.ok('POST', '/desk/fraud/cases', { orgId: partner.id, subject: 'Made-up customers' })
    await h.admin.ok('POST', `/desk/fraud/cases/${id}/close`, { outcome: 'confirmed', reason: 'Confirmed' })
    const [paid] = (await h.admin.ok('GET', '/desk/fraud')).recoverable
    await h.admin.ok('POST', `/desk/fraud/cases/${id}/recover`, { payableId: paid.id, reason: 'Made-up customer' })
    expect(await h.admin.no('POST', `/desk/fraud/cases/${id}/recover`, { payableId: paid.id, reason: 'again' })).toMatch(/already/)
    const seen = await partner.ok('GET', '/partner/earnings')
    expect(seen.items.some((e: Json) => e.explanation === 'Taken back after a check: Made-up customer' && e.amount_minor === `-${paid.amount_minor}`)).toBe(true)
    expect(await h.db.system((tx) => bookFaults(tx))).toEqual([])
  })
})

describe('credit notes', () => {
  const h = new Harness()
  beforeAll(async () => { await h.start('partner_platform_test_credit') })
  afterAll(() => h.stop())

  it('US-226 numbers one for each refund, on the invoice it came from', async () => {
    const product = await h.product(), partner = await h.partnerFor(product.id)
    const { customerToken } = await h.win(await h.deal(partner, product.id))
    await h.pay(customerToken)
    const [{ id }] = await h.db.system((tx) => tx.rows(`SELECT id FROM core.invoices`)) as any
    await h.admin.ok('POST', `/desk/invoices/${id}/refund`, { amount: '10', reason: 'Goodwill' })
    await h.admin.ok('POST', `/desk/invoices/${id}/refund`, { amount: '5', reason: 'Again' })
    const notes = await h.db.system((tx) => tx.rows(`SELECT ref, invoice_id, total_minor::text FROM core.credit_notes ORDER BY created_at, total_minor DESC`))
    expect(notes).toHaveLength(2)
    expect(notes.every((n) => /^CN-\d+$/.test(n.ref) && n.invoice_id === id)).toBe(true)
  })
})
