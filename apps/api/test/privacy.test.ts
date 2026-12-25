import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CHECKLIST, type Client, Harness, HIDDEN, type Json, type Reply } from './harness.ts'

const h = new Harness()
let product: { id: string; supplier: Client; offerId: string }
let partner: Client & { id: string }
let deal: string
let token: string
beforeAll(async () => {
  await h.start('partner_platform_test_privacy')
  product = await h.product()
  partner = await h.partnerFor(product.id)
  deal = await h.deal(partner, product.id)
})
afterAll(() => h.stop())

describe('a hidden company stays hidden', () => {
  it('through a whole deal, in every partner and customer response', async () => {
    const replies: Array<[string, Reply]> = []
    const look = async (who: string, r: Promise<Reply>) => { replies.push([who, await r]) }

    // Fill the deal with supplier activity of every kind.
    await product.supplier.ok('POST', `/supplier/deals/${deal}/activities`, { kind: 'call', summary: 'Orbit Systems called the customer' })
    await product.supplier.ok('POST', `/supplier/deals/${deal}/stage`, { to: 'qualified', evidence: { need: 'Wants OrbitERP' } })
    await product.supplier.ok('POST', `/supplier/deals/${deal}/messages`, { body: 'We can show the stock module on Monday.' })
    expect(await product.supplier.ok('POST', `/supplier/deals/${deal}/messages`, { body: 'I am from Orbit Systems, write to sam@orbitsys.io' })).toEqual({ status: 'held' })
    const won = await h.win(deal)
    token = won.customerToken
    await look('pay', h.call('GET', `/pay/${token}`))
    await h.pay(token)
    await product.supplier.ok('POST', `/supplier/orders/${won.orderId}/delivered`, { note: 'Delivered by Orbit Systems' })
    h.advance(31); await h.payout()

    const slug = (await partner.ok('GET', '/partner/products')).products[0].slug
    for (const p of ['/partner/home', '/partner/products', `/partner/products/${slug}`, '/partner/leads', '/partner/deals', `/partner/deals/${deal}`, '/partner/earnings', '/auth/me']) await look(p, partner.req('GET', p))
    await look('apply again', partner.req('POST', `/partner/products/${product.id}/apply`, { agreementVersion: 1 }))
    await look('bad stage', partner.req('POST', `/partner/deals/${deal}/stage`, { to: 'nowhere' }))
    await look('supplier area', partner.req('GET', '/supplier/offers'))
    await look('pay after', h.call('GET', `/pay/${token}`))
    await look('storefront', h.call('GET', '/public/products'))

    const ids = await h.db.system((tx) => tx.row(`SELECT o.id, o.ref, f.ref AS offer_ref FROM core.organizations o JOIN core.supplier_offers f ON f.supplier_org_id = o.id WHERE f.id = $1`, [product.offerId]))
    const secrets = [HIDDEN.orgName, 'Orbit Systems', 'orbitsys', 'OrbitERP', 'sam@', product.offerId, ids!.id, ids!.ref, ids!.offer_ref, '75000', 'net_price', 'margin']
    for (const [where, r] of replies) for (const s of secrets) expect(r.text.toLowerCase().includes(s.toLowerCase()), `${where} reveals "${s}"`).toBe(false)
    expect(replies.find(([w]) => w === `/partner/deals/${deal}`)![1].body.messages).toEqual([expect.objectContaining({ sender: 'Product Specialist', body: 'We can show the stock module on Monday.' })])
  })

  it('platform staff cannot name the company by accident', async () => {
    expect(await h.admin.no('POST', `/desk/deals/${deal}/messages`, { body: 'Orbit Systems will join the call' })).toMatch(/reveal/)
    const held = (await h.admin.ok('GET', '/desk/messages'))[0]
    expect(held.findings.map((f: Json) => f.kind)).toEqual(expect.arrayContaining(['supplier_name', 'email']))
    expect(await h.admin.no('POST', `/desk/messages/${held.id}/release`, {})).toMatch(/reveal/)
    await h.admin.ok('POST', `/desk/messages/${held.id}/release`, { body: 'The specialist will join the call.' })
    const seen = (await partner.ok('GET', `/partner/deals/${deal}`)).messages
    expect(seen.at(-1).body).toBe('The specialist will join the call.')
  })

  it('a listing that names the company, skips the checklist or lacks permission is refused', async () => {
    const base = { offerId: product.offerId, name: 'Finance Suite', summary: 's', description: 'd', brandMode: 'platform', salesControl: 'shared', workflow: 'subscription', price: '1000', commission: [{ key: 'a', kind: 'percent', rateBps: 1000, triggers: ['first_sale'] }] }
    expect(await h.admin.no('POST', '/desk/products', { ...base, description: 'Powered by Orbit-Systems' })).toMatch(/reveal/)
    const { id } = await h.admin.ok('POST', '/desk/products', base)
    expect(await h.admin.no('POST', `/desk/products/${id}/publish`, { ...CHECKLIST, metadataRemoved: false })).toMatch(/metadata removed/)
    const strict = await h.offer(product.supplier, { whiteLabelAllowed: false })
    expect(await h.admin.no('POST', '/desk/products', { ...base, offerId: strict })).toMatch(/not allowed/)
    const machine = await h.offer(product.supplier, {}, 'equipment')
    expect(await h.admin.no('POST', '/desk/products', { ...base, offerId: machine })).toMatch(/must name the company/)
  })

  it('on a company-branded product the name is shown', async () => {
    const p = await h.product({ supplier: product.supplier, product: { brandMode: 'supplier' } })
    const mine = await h.partnerFor(p.id)
    const d = await h.deal(mine, p.id)
    expect((await mine.ok('GET', `/partner/deals/${d}`)).deal.brand_name).toBe(HIDDEN.orgName)
    expect((await p.supplier.ok('GET', `/supplier/deals/${d}`)).deal.partner_contact_email).toMatch(/@partner.test/)
    expect(await p.supplier.ok('POST', `/supplier/deals/${d}/messages`, { body: 'Orbit Systems here, happy to help.' })).toEqual({ status: 'delivered' })
  })
})

describe('what the company sees', () => {
  it('names the partner and customer, but not the partner’s contact details, price or margin', async () => {
    const r = await product.supplier.req('GET', `/supplier/deals/${deal}`)
    expect(r.body.deal).toMatchObject({ partner_name: expect.stringMatching(/^partner/), customer_name: expect.stringMatching(/^Client/), partner_contact_email: null })
    const money = await product.supplier.req('GET', '/supplier/money')
    for (const t of [r.text, money.text]) { expect(t).not.toMatch(/@partner\.test/); expect(t).not.toContain('100000'); expect(t).not.toContain('margin') }
  })
  it('records every look at customer contact details', async () => {
    const views = async () => (await h.admin.ok('GET', '/desk/audit')).filter((e: Json) => e.type === 'customer.contact_viewed').length
    const before = await views()
    expect((await product.supplier.ok('POST', `/supplier/deals/${deal}/contact`)).contact_email).toMatch(/^dana@/)
    expect(await views()).toBe(before + 1)
  })
})

describe('duplicate customers', () => {
  it('gives the second partner the same answer as the first, and tells only the desk', async () => {
    const rival = await h.partnerFor(product.id)
    const customer = { companyName: 'ABC Manufacturing Ltd.', website: 'https://abc-mfg.example', contactEmail: 'karim@abc-mfg.example' }
    const first = await partner.req('POST', '/partner/leads', h.lead(product.id, customer))
    const second = await rival.req('POST', '/partner/leads', h.lead(product.id, { ...customer, companyName: 'ABC Mfg', website: 'www.abc-mfg.example/contact', contactEmail: 'other@abc-mfg.example' }))
    expect([second.status, Object.keys(second.body), second.body.status]).toEqual([first.status, Object.keys(first.body), first.body.status])
    const mine = await rival.req('GET', '/partner/leads')
    expect(mine.text).not.toMatch(/conflict|duplicate/i)
    expect(mine.text).not.toContain('ABC Manufacturing')

    const row = (await h.admin.ok('GET', '/desk/leads')).find((l: Json) => l.id === second.body.id)
    expect(row).toMatchObject({ conflict_level: 'exact', conflicts: [expect.objectContaining({ id: first.body.id })] })
    expect((await product.supplier.ok('GET', '/supplier/leads')).map((l: Json) => l.id)).not.toContain(second.body.id)
    expect(await h.admin.no('POST', `/desk/leads/${second.body.id}/decision`, { decision: 'accepted' })).toMatch(/duplicate/)
    await h.admin.ok('POST', `/desk/leads/${first.body.id}/decision`, { decision: 'accepted' })
    expect(await h.admin.no('POST', `/desk/leads/${second.body.id}/clear-conflict`, { reason: 'x' })).toMatch(/live deal/)
    expect(await partner.no('POST', '/partner/leads', h.lead(product.id, customer))).toMatch(/already registered/)
  })
  it('still finds the conflict when both register at the same instant', async () => {
    const others = await Promise.all([1, 2, 3, 4].map(() => h.org('partner')))
    for (const o of others) await h.join(o, product.id)
    const ids = await Promise.all(others.map((o, i) => o.ok('POST', '/partner/leads', h.lead(product.id, { companyName: `Delta Foods ${i}`, website: 'delta-foods.example' })).then((r) => r.id)))
    const levels = (await h.admin.ok('GET', '/desk/leads')).filter((l: Json) => ids.includes(l.id)).map((l: Json) => l.conflict_level).sort()
    expect(levels).toEqual(['exact', 'exact', 'exact', 'none'])
  })
  it('sends similar names to manual review, and clearing them lets the lead continue', async () => {
    const rival = await h.partnerFor(product.id)
    await partner.ok('POST', '/partner/leads', h.lead(product.id, { companyName: 'Greenfield Textiles Ltd' }))
    const b = await rival.ok('POST', '/partner/leads', h.lead(product.id, { companyName: 'Greenfield Textile' }))
    expect((await h.admin.ok('GET', '/desk/leads')).find((l: Json) => l.id === b.id).conflict_level).toBe('similar')
    await h.admin.ok('POST', `/desk/leads/${b.id}/clear-conflict`, { reason: 'Different companies' })
    expect((await product.supplier.ok('GET', '/supplier/leads')).map((l: Json) => l.id)).toContain(b.id)
    await product.supplier.ok('POST', `/supplier/leads/${b.id}/response`, { canServe: true })
    expect((await h.admin.ok('POST', `/desk/leads/${b.id}/decision`, { decision: 'accepted' })).dealId).toBeTruthy()
  })
})

describe('access', () => {
  it('refuses other organizations’ deals, wrong audiences and signed-out callers', async () => {
    const stranger = await h.org('partner')
    expect((await stranger.req('GET', `/partner/deals/${deal}`)).status).toBe(404)
    expect((await stranger.req('POST', `/partner/deals/${deal}/messages`, { body: 'hi' })).status).toBe(404)
    const otherSupplier = await h.org('supplier')
    expect((await otherSupplier.req('POST', `/supplier/deals/${deal}/contact`)).status).toBe(404)
    expect((await partner.req('GET', '/desk/money')).status).toBe(403)
    expect((await h.call('GET', '/partner/deals')).status).toBe(401)
    expect((await h.call('GET', '/pay/not-a-real-token')).status).toBe(404)
  })
  it('a waiting or suspended partner cannot act', async () => {
    const r = await h.call('POST', '/auth/register', { kind: 'partner', orgName: 'New', country: 'US', name: 'N', email: 'new@x.test', password: 'long-enough-1' })
    expect((await h.call('POST', `/partner/products/${product.id}/apply`, { agreementVersion: 1 }, r.body.token)).body.message).toMatch(/waiting for approval/)
    const p = await h.partnerFor(product.id)
    await h.admin.ok('POST', `/desk/organizations/${p.id}/suspend`, { reason: 'Breach' })
    expect(await p.no('POST', '/partner/leads', h.lead(product.id))).toMatch(/suspended/)
  })
  it('finance actions need the finance role', async () => {
    await h.db.system(async (tx) => { await tx.rows(`INSERT INTO core.users (email, name, password_hash) SELECT 'coord@platform.test', 'Coordinator', password_hash FROM core.users WHERE email = 'admin@platform.test'`); await tx.rows(`INSERT INTO core.memberships SELECT u.id, o.id, 'coordinator' FROM core.users u, core.organizations o WHERE u.email = 'coord@platform.test' AND o.kind = 'platform'`) })
    const coord = await h.login('coord@platform.test')
    expect((await coord.req('POST', '/desk/payouts', {})).status).toBe(403)
    expect((await coord.req('PUT', '/desk/settings', { key: 'min_margin_bps', value: 0 })).status).toBe(403)
    expect((await coord.req('GET', '/desk/leads')).status).toBe(200)
    expect(await coord.no('PUT', `/desk/products/${product.id}/price`, { price: '860', overrideReason: 'please' })).toMatch(/Only finance/)
  })
  it('limits repeated sign-in attempts', async () => {
    const codes = []
    for (let i = 0; i < 12; i++) codes.push((await h.call('POST', '/auth/login', { email: 'nobody@x.test', password: 'wrong' })).status)
    expect(codes).toEqual([...Array(10).fill(401), 429, 429])
  })
})

describe('rules', () => {
  it('regulated categories stay closed until a country is enabled', async () => {
    const s = await h.org('supplier')
    const offerId = await h.offer(s, { title: 'Clinic plan' }, 'healthcare')
    const { id } = await h.admin.ok('POST', '/desk/products', { offerId, name: 'Clinic plan', summary: 's', description: 'd', brandMode: 'supplier', salesControl: 'shared', workflow: 'referral', price: '1000', commission: [{ key: 'a', kind: 'percent', rateBps: 500, triggers: ['first_sale'] }] })
    expect(await h.admin.no('POST', `/desk/products/${id}/publish`, {})).toMatch(/regulated/)
    const cat = (await h.admin.ok('GET', '/desk/products')).categories.find((c: Json) => c.slug === 'healthcare')
    await h.admin.ok('POST', `/desk/categories/${cat.id}/countries`, { country: 'SG', legalNote: 'Reviewed' })
    await h.admin.ok('POST', `/desk/products/${id}/publish`, {})
    const p = await h.partnerFor(id)
    expect(await p.no('POST', '/partner/leads', h.lead(id))).toMatch(/cannot be sold in US/)
    await p.ok('POST', '/partner/leads', h.lead(id, { country: 'SG' }))
  })
  it('a demo needs a date and outcome, and only the desk can win', async () => {
    const d = await h.deal(partner, product.id)
    expect(await partner.no('POST', `/partner/deals/${d}/stage`, { to: 'demo_done' })).toMatch(/Demo date, Outcome/)
    await partner.ok('POST', `/partner/deals/${d}/stage`, { to: 'demo_done', evidence: { demoDate: '2026-02-01', outcome: 'Asked for a quote' } })
    expect(await partner.no('POST', `/partner/deals/${d}/stage`, { to: 'won' })).toMatch(/Only the platform/)
  })
  it('protection ends without activity, freeing the customer for someone else', async () => {
    const lead = h.lead(product.id)
    await h.deal(partner, product.id, lead)
    h.advance(91); await h.sweep()
    expect((await partner.ok('GET', '/partner/leads')).find((l: Json) => l.company_name === lead.companyName).status).toBe('expired')
    const rival = await h.partnerFor(product.id)
    const again = await rival.ok('POST', '/partner/leads', { ...lead })
    expect((await h.admin.ok('GET', '/desk/leads')).find((l: Json) => l.id === again.id).conflict_level).toBe('none')
  })
  it('an unanswered lead is escalated to the desk', async () => {
    await partner.ok('POST', '/partner/leads', h.lead(product.id))
    h.advance(6); await h.sweep()
    expect((await h.admin.ok('GET', '/desk/home')).tasks.some((t: Json) => t.kind === 'overdue_task')).toBe(true)
  })
})
