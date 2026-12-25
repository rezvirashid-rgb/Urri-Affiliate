import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Harness, HIDDEN, type Json, type Supplier } from './harness.ts'

/** Your own catalogue: adding products in one step or from a sheet, and what they cost you. */
const h = new Harness()
let supplier: Supplier, categoryId: string
beforeAll(async () => {
  await h.start('partner_platform_test_catalogue')
  supplier = await h.supplier(HIDDEN)
  categoryId = (await h.admin.ok('GET', '/desk/products')).categories.find((c: Json) => c.slug === 'software').id
})
afterAll(() => h.stop())
const commission = [{ key: 'first', kind: 'percent', rateBps: 1000, triggers: ['first_sale', 'recurring'] }]
const form = (over: Json = {}, supply: Json = {}) => ({ name: 'Stock Desk', summary: 'Know your stock', description: 'Stock for every branch.', brandMode: 'platform', price: '1000', commission, supply: { supplierId: supplier.id, categoryId, billing: 'monthly', currency: 'USD', netPrice: '750', ...supply }, ...over })
const products = async () => (await h.admin.ok('GET', '/desk/products')).products as Json[]

describe('adding a product in one step', () => {
  it('stores the supplier, cost and price together, as a draft', async () => {
    const { id } = await h.admin.ok('POST', '/desk/products', form({ features: ['Stock counts'] }))
    const detail = await h.admin.ok('GET', `/desk/products/${id}`)
    expect(detail.product).toMatchObject({ status: 'draft', supplier_id: supplier.id, details: { features: ['Stock counts'] } })
    expect((await supplier.detail()).offers[0]).toMatchObject({ net_price_minor: '75000', price_minor: '100000', product_name: 'Stock Desk', status: 'approved' })
  })
  it('refuses the supplier’s name, a missing cost and a price without enough profit, and keeps nothing', async () => {
    const before = (await supplier.detail()).offers.length
    expect(await h.admin.no('POST', '/desk/products', form({ name: 'A', description: 'Made by Orbit Systems' }))).toMatch(/reveal/)
    expect(await h.admin.no('POST', '/desk/products', form({ name: 'B' }, { netPrice: undefined }))).toMatch(/pay the supplier/)
    expect(await h.admin.no('POST', '/desk/products', form({ name: 'C', price: '860' }))).toBeTruthy()
    expect((await supplier.detail()).offers).toHaveLength(before)
  })
})

describe('importing a sheet', () => {
  const head = 'Product,Summary,Description,Category,Supplier,Billing,Currency,Cost,Price,Commission %,Renewal commission %,Features'
  const send = (table: string, save = false) => h.admin.ok('POST', '/desk/import', { table, save })
  const row = (name: string, more = `${HIDDEN.name},monthly,usd,"1,500","2,500",20,10%,Reports; Alerts`) => `${name},Short text,Longer text,Business software,${more}`

  it('a check stores nothing, and the import then makes drafts', async () => {
    const table = [head, row('Till Desk'), row('Van Desk')].join('\n'), before = (await products()).length
    const check = await send(table)
    expect(check).toMatchObject({ saved: false, rows: [{ line: 2, name: 'Till Desk', errors: [] }, { line: 3, errors: [] }] })
    expect(await products()).toHaveLength(before)
    expect((await send(table, true)).saved).toBe(true)
    const till = (await products()).find((p) => p.name === 'Till Desk')
    expect(till).toMatchObject({ status: 'draft' })
    const { product } = await h.admin.ok('GET', `/desk/products/${till!.id}`)
    expect(product.details.features).toEqual(['Reports', 'Alerts'])
    expect((await supplier.detail()).offers.find((o: Json) => o.product_name === 'Till Desk')).toMatchObject({ net_price_minor: '150000', price_minor: '250000', currency: 'USD' })
  })
  it('names every fault by its row, and one bad row keeps the others out', async () => {
    const before = (await products()).length
    const r = await send([head, row('Good One'), '', row('Bad One', 'Nobody Ltd,weekly,usd,1,2,abc,,'), row('Till Desk'), row('Leaky').replace('Longer text', 'From Orbit Systems'), row('Thin', `${HIDDEN.name},monthly,usd,990,1000,20,,`), row('Good One')].join('\n'), true)
    expect(r.saved).toBe(false)
    const at = (line: number) => r.rows.find((x: Json) => x.line === line).errors.join(' | ')
    expect(at(2)).toBe('')
    expect(at(4)).toMatch(/Nobody Ltd.*Billing.*Commission/)
    expect(at(5)).toMatch(/already exists/)
    expect(at(6)).toMatch(/reveal/)
    expect(at(7)).toBeTruthy()
    expect(at(8)).toMatch(/already exists/)
    expect(await products()).toHaveLength(before)
  })
  it('explains a sheet without the right columns', async () => {
    expect(await h.admin.no('POST', '/desk/import', { table: 'Product,Price\nA,1' })).toMatch(/missing: Summary/)
    expect(await h.admin.no('POST', '/desk/import', { table: 'Product' })).toMatch(/heading row/)
  })
})

describe('a new purchase price', () => {
  it('applies to the next payment, and to running subscriptions only when you say so', async () => {
    const p = await h.product({ supplier }), partner = await h.partnerFor(p.id)
    const deal = await h.deal(partner, p.id), { customerToken } = await h.win(deal)
    await h.pay(customerToken)
    const costs = async () => (await supplier.detail()).purchases.filter((x: Json) => x.opportunity_id === deal).map((x: Json) => x.amount_minor)
    const month = async () => { h.advance(31); await h.sweep(); await h.pay(customerToken) }
    await h.admin.ok('PUT', `/desk/products/${p.id}/cost`, { cost: '760', reason: 'Yearly review' })
    await month()
    expect(await costs()).toEqual(['75000', '75000'])
    await h.admin.ok('PUT', `/desk/products/${p.id}/cost`, { cost: '770', moveExisting: true, reason: 'All customers' })
    await month()
    expect((await costs())[0]).toBe('77000')
    expect(await h.admin.no('PUT', `/desk/products/${p.id}/cost`, { cost: '990', reason: 'Too much' })).toBeTruthy()
    await h.checkBooks()
  })
})
