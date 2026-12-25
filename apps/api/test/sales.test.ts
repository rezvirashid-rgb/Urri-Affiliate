import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Harness } from './harness.ts'

const h = new Harness()
beforeAll(() => h.start('partner_platform_test_sales'))
afterEach(() => h.checkBooks())
afterAll(() => h.stop())
const oneTime = { offer: { billing: 'one_time' }, product: { commission: [{ key: 'sale', kind: 'percent', rateBps: 1000, triggers: ['first_sale'] }] } }

describe('sales and profit report', () => {
  it('shows who sold what to whom, what it cost and what is left, also after a refund', async () => {
    const { id: product, supplier } = await h.product(oneTime)
    const partner = await h.partnerFor(product), other = await h.partnerFor(product)
    const deal = await h.deal(partner, product), won = await h.win(deal, { taxBps: 1500 })
    await h.pay(won.customerToken)
    await h.pay((await h.win(await h.deal(other, product), { quantity: 2 })).customerToken)

    const all = await h.admin.ok('GET', '/desk/sales')
    expect(all.totals).toEqual([expect.objectContaining({ currency: 'USD', sales: 2, customers: 2, price: '300000', refund: '0', tax: '15000', cost: '225000', commission: '30000' })])
    expect(all.groups.map((g: { id: string; price: string }) => [g.id, g.price])).toEqual([[other.id, '200000'], [partner.id, '100000']])

    const line = (await h.admin.ok('GET', `/desk/sales?partner=${partner.id}`)).lines
    expect(line).toHaveLength(1)
    // 1,000 − 750 − 100 − 33.35 gateway fee on 1,150
    expect(line[0]).toMatchObject({ deal_id: deal, partner_id: partner.id, supplier_id: supplier.id, price: '100000', refund: '0', cost: '75000', commission: '10000', fee: '3335', profit: '11665', supplier_owed: '75000', partner_owed: '10000' })

    const invoice = (await h.admin.ok('GET', `/desk/deals/${deal}`)).invoices[0].id
    await h.admin.ok('POST', `/desk/invoices/${invoice}/refund`, { amount: '575', reason: 'Half was not used' })
    const [after] = (await h.admin.ok('GET', `/desk/sales?partner=${partner.id}&by=product`)).lines
    expect(after).toMatchObject({ price: '100000', refund: '50000', tax: '7500', cost: '37500', commission: '5000', fee: '3335', profit: '4165', supplier_owed: '37500', partner_owed: '5000' })
  })

  it('counts a day once at each end of a period', async () => {
    const today = h.now.toISOString().slice(0, 10), before = new Date(h.now.getTime() - 86_400_000).toISOString().slice(0, 10)
    expect((await h.admin.ok('GET', `/desk/sales?from=${today}&to=${today}`)).lines).toHaveLength(2)
    expect((await h.admin.ok('GET', `/desk/sales?to=${before}`)).totals).toEqual([])
    expect(await h.admin.no('GET', '/desk/sales?from=yesterday')).toBeTruthy()
  })

  it('lists step payments, which belong to no sale, on their own', async () => {
    const { id: product } = await h.product({ offer: { billing: 'one_time' }, product: { commission: [{ key: 'sale', kind: 'percent', rateBps: 500, triggers: ['first_sale'] }, { key: 'step', kind: 'milestone', stage: 'qualified', amount: '20' }] } })
    const partner = await h.partnerFor(product), deal = await h.deal(partner, product)
    await h.admin.ok('POST', `/desk/deals/${deal}/stage`, { to: 'qualified', evidence: { need: 'Yes' } })
    await h.admin.ok('POST', `/desk/deals/${deal}/milestones`, { key: 'step' })
    expect((await h.admin.ok('GET', '/desk/sales')).other).toEqual([{ currency: 'USD', steps: '-2000', plans: '0', extra_fees: '0', total: '-2000' }])
    expect((await h.admin.ok('GET', `/desk/sales?product=${product}`)).other).toEqual([])
  })

  it('exports the same lines and stays closed to partners', async () => {
    const csv = (await h.admin.req('GET', '/desk/sales/export')).text
    expect(csv.split('\r\n')[0]).toContain('sold by,supplier,currency,price before tax,refund,tax,supplier cost,partner commission,payment fee,profit')
    expect(csv).toContain('1000.00,500.00,75.00,375.00,50.00,33.35,41.65')
    const partner = await h.org('partner')
    for (const path of ['/desk/sales', '/desk/sales/export']) expect((await partner.req('GET', path)).status).toBe(403)
  })
})
