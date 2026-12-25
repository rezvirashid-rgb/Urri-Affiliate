import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Client, Harness, type Json, PASSWORD } from './harness.ts'

const h = new Harness()
beforeAll(() => h.start('partner_platform_test_customers'))
afterEach(() => h.checkBooks())
afterAll(() => h.stop())

const HOUSE = 'd1ec7000-0000-4000-8000-000000000001'
const terms = { offer: { billing: 'one_time' }, product: { commission: [{ key: 'sale', kind: 'percent', rateBps: 1000, triggers: ['first_sale'] }, { key: 'step', kind: 'milestone', stage: 'qualified', amount: '20' }] } }
const mailTo = async (email: string, find: RegExp) => (await h.db.system((tx) => tx.rows(`SELECT body FROM core.outbox WHERE recipient = $1 ORDER BY id DESC`, [email]))).map((m) => find.exec(m.body)?.[1]).find(Boolean)!
const register = async (email: string, over: Json = {}) => new Client(h, (await h.call('POST', '/auth/register', { kind: 'customer', orgName: 'Any Company', country: 'US', name: 'Dana Buyer', email, password: PASSWORD, ...over })).body.token)
const confirm = async (c: Client, email: string) => c.ok('POST', `/auth/verify/${await mailTo(email, /\/verify\/([\w-]+)/)}`)
const slugOf = async (id: string) => (await h.db.system((tx) => tx.row(`SELECT slug FROM core.products WHERE id = $1`, [id])))!.slug as string
const contactOf = async (deal: string) => (await h.db.system((tx) => tx.row(`SELECT l.contact_email FROM core.leads l JOIN core.opportunities o ON o.lead_id = l.id WHERE o.id = $1`, [deal])))!.contact_email as string

describe('customer accounts', () => {
  it('open the deals of a confirmed address, and nothing else', async () => {
    const { id: product } = await h.product(terms)
    const partner = await h.partnerFor(product), deal = await h.deal(partner, product), other = await h.deal(partner, product)
    await h.win(deal); await h.win(other)
    const email = await contactOf(deal), c = await register(email)
    expect((await c.ok('GET', '/auth/me')).kind).toBe('customer')

    // Before the address is confirmed there is nothing to see.
    expect((await c.ok('GET', '/portal/me')).deals).toEqual([])
    const invoice = (await h.admin.ok('GET', `/desk/deals/${deal}`)).invoices[0].id, foreign = (await h.admin.ok('GET', `/desk/deals/${other}`)).invoices[0].id
    expect((await c.req('GET', `/portal/me/invoices/${invoice}`)).status).toBe(404)

    await confirm(c, email)
    const home = await c.ok('GET', '/portal/me')
    expect(home.deals.map((d: Json) => d.id)).toEqual([deal])
    expect(home.invoices.map((i: Json) => i.id)).toEqual([invoice])
    expect((await c.req('GET', `/portal/me/invoices/${foreign}`)).status).toBe(404)
    expect((await c.req('POST', `/portal/me/invoices/${foreign}/pay`)).status).toBe(404)
    expect((await c.req('POST', '/portal/me/tickets', { kind: 'support', subject: 'x', body: 'y', dealId: other })).status).toBe(404)
    await c.ok('POST', `/portal/me/invoices/${invoice}/pay`)

    const t = await c.ok('POST', '/portal/me/tickets', { kind: 'support', subject: 'Printer', body: 'It does not print' })
    await c.ok('POST', `/portal/me/tickets/${t.id}/messages`, { body: 'Any news?' })
    expect((await c.ok('GET', `/portal/me/tickets/${t.id}`)).messages).toHaveLength(2)
    await c.ok('PUT', '/portal/me/consents', { email: true, phone: false })
    expect((await c.ok('GET', '/portal/me')).consents).toEqual(expect.arrayContaining([expect.objectContaining({ channel: 'phone', allowed: false })]))

    const stranger = await register('stranger@else.example')
    await confirm(stranger, 'stranger@else.example')
    expect((await stranger.ok('GET', '/portal/me')).deals).toEqual([])
    expect((await stranger.req('GET', `/portal/me/tickets/${t.id}`)).status).toBe(404)
    // Not for visitors, partners or the desk, and an account opens no other side.
    for (const who of [partner, h.admin]) expect((await who.req('GET', '/portal/me')).status).toBe(401)
    expect((await h.call('GET', '/portal/me')).status).toBe(401)
    for (const path of ['/partner/earnings', '/desk/home', '/account', '/desk/sales', '/insights']) expect((await c.req('GET', path)).status, path).toBe(403)
  })

  it('a person who typed someone else\'s address never gets their orders', async () => {
    const { id: product } = await h.product(terms)
    const deal = await h.deal(await h.partnerFor(product), product), email = await contactOf(deal)
    const thief = await register(email), link = await mailTo(email, /\/verify\/([\w-]+)/)
    // The owner of the mailbox opens the link without being signed in to that account.
    expect((await h.call('POST', `/auth/verify/${link}`)).body.message).toMatch(/Sign in first/)
    expect(await thief.no('POST', '/my/team/invites', { email: 'friend@thief.example', role: 'admin' })).toMatch(/Confirm your own/)
    // A new password from the mailbox ends the other session and gives the owner the account.
    await h.call('POST', '/auth/forgot', { email })
    await h.call('POST', `/auth/reset/${await mailTo(email, /\/reset\/([\w-]+)/)}`, { password: 'my-own-password' })
    expect((await thief.req('GET', '/portal/me')).status).toBe(401)
    const owner = new Client(h, (await h.call('POST', '/auth/login', { email, password: 'my-own-password' })).body.token)
    expect((await owner.ok('GET', '/portal/me')).deals).toHaveLength(1)
  })

  it('stay with the partner whose link brought them, also for later questions', async () => {
    const { id: product } = await h.product(terms), { id: second } = await h.product(terms), { id: third } = await h.product(terms)
    const partner = await h.partnerFor(product, second)
    const { code } = await partner.ok('POST', '/partner/links', { productId: product, campaign: 'Fair' })
    const c = await register('ana@corner.example', { orgName: 'Corner Shop', code })
    await confirm(c, 'ana@corner.example')
    await c.ok('POST', '/my/enquiries', { product: await slugOf(second), message: 'What does it cost for ten people?', wantsQuote: true, consent: true })
    await c.ok('POST', '/my/enquiries', { product: await slugOf(third), message: 'And this one?', consent: true })
    const { enquiries } = await c.ok('GET', '/my')
    expect(Object.fromEntries(enquiries.map((e: Json) => [e.message, !!e.partner_name]))).toEqual({ 'What does it cost for ten people?': true, 'And this one?': false })
    expect((await partner.ok('GET', '/partner/prospects')).prospects).toHaveLength(1)
    expect((await h.admin.ok('GET', '/desk/enquiries')).enquiries.find((e: Json) => e.wants_quote)).toMatchObject({ company_name: 'Corner Shop', contact_email: 'ana@corner.example' })
  })

  it('save products and share the account with colleagues', async () => {
    const { id: product } = await h.product(terms)
    const c = await register('boss@team.example')
    await confirm(c, 'boss@team.example')
    await c.ok('POST', `/my/saved/${product}`); await c.ok('POST', `/my/saved/${product}`)
    const saved = (await c.ok('GET', '/my')).saved
    expect(saved).toHaveLength(1)
    expect(JSON.stringify(saved)).not.toMatch(/supplier|net_price|Orbit/i)
    const { link } = await c.ok('POST', '/my/team/invites', { email: 'mate@team.example', role: 'member' })
    const joined = await h.call('POST', `/auth/invites/${link.split('/').pop()}`, { name: 'Mate', password: PASSWORD })
    expect(joined.body).toEqual({ token: expect.any(String) })
    const mate = new Client(h, joined.body.token)
    expect((await mate.ok('GET', '/my')).saved).toHaveLength(1)
    expect((await mate.req('POST', '/my/team/invites', { email: 'x@team.example', role: 'admin' })).status).toBe(403)
    await c.ok('DELETE', `/my/saved/${product}`)
    expect((await mate.ok('GET', '/my')).saved).toEqual([])
  })
})

describe('direct sales', () => {
  it('the desk answers an enquiry itself and pays no commission', async () => {
    const { id: product, supplier } = await h.product(terms)
    await h.call('POST', '/public/enquiries', { product: await slugOf(product), companyName: 'Walk In', country: 'US', contactName: 'Wen', contactEmail: 'wen@walkin.example', message: 'Interested', consent: true })
    const e = (await h.admin.ok('GET', '/desk/enquiries')).enquiries.find((x: Json) => x.company_name === 'Walk In')
    const { dealId } = await h.admin.ok('POST', `/desk/enquiries/${e.id}/direct`)
    expect(await h.admin.no('POST', `/desk/enquiries/${e.id}/direct`)).toMatch(/already/)
    await h.admin.ok('POST', `/desk/deals/${dealId}/stage`, { to: 'qualified', evidence: { need: 'Yes' } })
    const { orderId, customerToken } = await h.win(dealId)
    await h.pay(customerToken)
    await h.admin.ok('POST', `/desk/orders/${orderId}/delivered`, {})
    const [sale] = (await h.admin.ok('GET', `/desk/sales?partner=${HOUSE}`)).lines
    expect(sale).toMatchObject({ partner: 'Direct sales', supplier_id: supplier.id, price: '100000', cost: '75000', commission: '0', profit: '22100' })
    h.advance(31); await h.payout()
    expect((await h.admin.ok('GET', '/desk/money')).payouts.filter((p: Json) => p.org_id === HOUSE)).toEqual([])

    // The customer sees the owner's name, and the same page as everyone else.
    const c = await register('wen@walkin.example')
    await confirm(c, 'wen@walkin.example')
    expect((await c.ok('GET', '/portal/me')).deals[0].partner_name).toBe('Platform')
    expect((await c.ok('GET', '/my')).enquiries[0]).toMatchObject({ partner_name: null, deal_id: dealId })
  })

  it('never appears among partners, and a partner\'s customer is not taken silently', async () => {
    const { id: product } = await h.product(terms)
    const partner = await h.partnerFor(product), lead = h.lead(product)
    await partner.ok('POST', '/partner/leads', lead)
    const direct = await h.admin.ok('POST', '/desk/leads', lead)
    expect(direct.dealId).toBeUndefined()
    expect((await h.admin.ok('GET', '/desk/leads')).find((l: Json) => l.id === direct.leadId)).toMatchObject({ partner_name: 'Direct sales', conflict_level: 'exact' })
    for (const path of ['/desk/approvals', `/desk/products/${product}`]) expect(JSON.stringify(await h.admin.ok('GET', path))).not.toContain('Direct sales')
    expect(JSON.stringify((await h.call('GET', '/public/partners')).body)).not.toContain('Direct sales')
    expect((await h.admin.req('GET', `/desk/organizations/${HOUSE}`)).status).toBe(404)
    expect(await h.admin.no('POST', `/desk/organizations/${HOUSE}/suspend`, { reason: 'x' })).toMatch(/cannot be changed/)
    // Time does not end the owner's own deals.
    const own = await h.admin.ok('POST', '/desk/leads', h.lead(product))
    h.advance(400); await h.sweep()
    expect((await h.admin.ok('GET', `/desk/deals/${own.dealId}`)).deal.stage_type).toBe('open')
  })

  it('someone who asks twice stays one customer in the partner list, with both questions', async () => {
    const { id } = await h.product(terms), slug = await slugOf(id), partner = await h.partnerFor(id)
    const { code } = (await partner.ok('POST', '/partner/links', { productId: id, campaign: 'Twice' }).then(() => partner.ok('GET', '/partner/prospects'))).links[0]
    const ask = (message: string, email: string) => h.call('POST', '/public/enquiries', { product: slug, code, companyName: 'Asks Twice', country: 'US', contactName: 'Pat', contactEmail: email, message, consent: true })
    for (const [m, email] of [['For ten people', 'pat@twice.test'], ['Now for twelve', 'Pat@twice.test'], ['Someone else', 'other@twice.test']]) expect((await ask(m!, email!)).status).toBeLessThan(300)
    const { prospects } = await partner.ok('GET', '/partner/prospects')
    expect(prospects).toHaveLength(2)
    const pat = prospects.find((p: Json) => /twelve/.test(p.requirement))
    expect(pat.requirement).toBe('For ten people\n\nNow for twelve')
    const page = await partner.ok('GET', `/partner/prospects/${pat.id}`)
    expect(page.contacts).toHaveLength(1)
    expect(page.conversations).toHaveLength(2)
  })
})
