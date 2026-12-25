import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { codeAt, stepOf } from '../src/identity/totp.ts'
import { type Client, Harness, HIDDEN, type Json, type Supplier } from './harness.ts'

/** What each side may not do, and how money waits. */
const h = new Harness()
let product: { id: string; supplier: Supplier; offerId: string }
let partner: Client & { id: string }, rival: Client & { id: string }
const later = (days: number) => new Date(h.now.getTime() + days * 86_400_000).toISOString()
const quote = (over: Json = {}) => ({ quantity: 1, scope: 'All modules', terms: 'Paid each month', ...over })
const quotesOf = async (deal: string) => (await h.admin.ok('GET', `/desk/deals/${deal}`)).quotes
async function linkFor(email: string): Promise<{ token: string; quoteId?: string }> {
  const m = await h.db.system((tx) => tx.row(`SELECT body FROM core.outbox WHERE recipient = $1 AND body LIKE '%/c/%' ORDER BY created_at DESC LIMIT 1`, [email]))
  const x = /\/c\/([\w-]+)(?:\/quotes\/([\w-]+))?/.exec(m!.body)!
  return { token: x[1]!, quoteId: x[2] }
}
const mailed = async (email: string, part: string) => new RegExp(`/${part}/([\\w-]+)`).exec((await h.db.system((tx) => tx.row(`SELECT body FROM core.outbox WHERE recipient = $1 AND body LIKE $2 ORDER BY created_at DESC LIMIT 1`, [email, `%/${part}/%`])))!.body)![1]!
async function join(who: Client, email: string, role: string): Promise<Client> {
  await who.ok('POST', '/account/team/invites', { email, role })
  await h.call('POST', `/auth/invites/${await mailed(email, 'join')}`, { name: 'New Person', password: 'test-password-1' })
  return h.login(email)
}
async function sent(deal: string, by: Client = h.admin, over: Json = { taxBps: 0 }) {
  const { id } = await by.ok('POST', `/work/deals/${deal}/quotes`, quote(over))
  await by.ok('POST', `/work/quotes/${id}/send`)
  return id as string
}

beforeAll(async () => {
  h.now = new Date()
  await h.start('partner_platform_test_rules')
  product = await h.product()
  partner = await h.partnerFor(product.id)
  rival = await h.partnerFor(product.id)
}, 30_000)
afterAll(() => h.stop())

describe('quotes that need a decision', () => {
  it('wait when the discount is above the limit, and only finance or an admin can go below the margin', async () => {
    await h.admin.ok('PUT', `/desk/products/${product.id}`, { productType: 'saas', maxDiscountBps: 200 })
    await h.admin.ok('POST', '/desk/tax-rates', { country: 'US', rateBps: 0, note: 'Test' })
    const deal = await h.deal(partner, product.id)
    expect(await partner.ok('POST', `/work/deals/${deal}/quotes`, quote({ discountBps: 200 }))).toMatchObject({ status: 'approved' })
    const big = await partner.ok('POST', `/work/deals/${deal}/quotes`, quote({ discountBps: 1500 }))
    expect(big).toMatchObject({ status: 'waiting_approval' })
    expect(await partner.no('POST', `/work/quotes/${big.id}/send`)).toMatch(/waiting/)
    const seen = JSON.stringify((await partner.ok('GET', `/partner/deals/${deal}`)).quotes)
    expect(seen).not.toMatch(/margin/i)
    expect((await quotesOf(deal))[0].approval_reasons).toEqual(expect.arrayContaining(['Discount above 2%']))
    expect(await h.admin.no('POST', `/desk/quotes/${big.id}/decision`, { status: 'approved' })).toMatch(/reason/i)
    expect(await rival.no('POST', `/work/deals/${deal}/quotes`, quote())).toMatch(/not found/i)
  })

  it('an expired quote or link opens nothing, and another customer\'s records stay closed', async () => {
    const one = await h.deal(partner, product.id, { contactEmail: 'one@a.example' }), two = await h.deal(partner, product.id, { contactEmail: 'two@b.example' })
    await sent(one); await sent(two)
    const a = await linkFor('one@a.example'), b = await linkFor('two@b.example')
    for (const path of [`quotes/${b.quoteId}`]) expect((await h.call('GET', `/portal/${a.token}/${path}`)).status).toBe(404)
    expect((await h.call('POST', `/portal/${a.token}/quotes/${b.quoteId}/accept`, { name: 'X', title: 'Y', agree: true })).status).toBe(404)
    expect((await h.call('POST', `/portal/${a.token}/tickets`, { kind: 'support', subject: 'x', body: 'y', dealId: two })).status).toBe(404)
    expect((await h.call('GET', '/portal/not-a-real-link')).status).toBe(404)
    h.advance(31); await h.sweep()
    expect((await h.call('POST', `/portal/${a.token}/quotes/${a.quoteId}/accept`, { name: 'X', title: 'Y', agree: true })).status).toBe(422)
    h.advance(160)
    expect((await h.call('GET', `/portal/${a.token}`)).status).toBe(404)
  })
})

describe('who may sell what', () => {
  it('a lead inside someone else\'s exclusive area goes to the desk without naming them', async () => {
    await h.admin.ok('POST', `/desk/products/${product.id}/exclusivities`, { partnerOrgId: rival.id, country: 'SG', endsAt: later(100) })
    const reply = await partner.req('POST', '/partner/leads', h.lead(product.id, { country: 'SG' }))
    expect(reply.status).toBe(201)
    const mine = (await partner.req('GET', '/partner/leads')).text
    const rivalName = (await rival.ok('GET', '/account')).account.name
    expect(reply.text + mine).not.toContain(rivalName)
    const row = (await h.admin.req('GET', '/desk/leads')).text
    expect(row).toContain('has exclusivity here')
  })

  it('an invite-only product is invisible until the partner is invited', async () => {
    const p = await h.product({ supplier: product.supplier, product: { name: 'Quiet Suite' } })
    await h.admin.ok('PUT', `/desk/products/${p.id}`, { productType: 'saas', recruitment: 'invite' })
    expect((await partner.req('GET', '/partner/products')).text).not.toContain('Quiet Suite')
    await h.admin.ok('POST', `/desk/products/${p.id}/invitations`, { partnerOrgId: partner.id })
    expect((await partner.req('GET', '/partner/products')).text).toContain('Quiet Suite')
    expect((await rival.req('GET', '/partner/products')).text).not.toContain('Quiet Suite')
  })

  it('an enquiry without a partner waits for the desk to choose one who sells the product', async () => {
    const { slug } = (await partner.ok('GET', '/partner/products')).products.find((p: Json) => p.id === product.id)
    await h.call('POST', '/public/enquiries', { product: slug, companyName: 'Walk In', country: 'US', contactName: 'Wen', contactEmail: 'wen@walkin.example', message: 'Interested', consent: true })
    const e = (await h.admin.ok('GET', '/desk/enquiries')).enquiries.find((x: Json) => x.company_name === 'Walk In')
    expect(e.partner_org_id).toBeNull()
    const stranger = await h.org('partner')
    expect(await h.admin.no('POST', `/desk/enquiries/${e.id}/partner`, { partnerOrgId: stranger.id })).toBeTruthy()
    await h.admin.ok('POST', `/desk/enquiries/${e.id}/partner`, { partnerOrgId: partner.id })
    expect((await partner.ok('GET', '/partner/prospects')).prospects.map((p: Json) => p.name)).toContain('Walk In')
    expect((await rival.ok('GET', '/partner/prospects')).prospects).toHaveLength(0)
  })

  it('the public directory shows only who agreed to be shown, and never a supplier', async () => {
    expect((await h.call('GET', '/public/partners')).body.partners).toHaveLength(0)
    await partner.ok('PUT', '/account', { publicProfile: true, partnerType: 'agency', industries: ['Retail'], coverage: ['US'], about: 'We sell software' })
    const [listed] = (await h.call('GET', '/public/partners?industry=retail')).body.partners
    expect((await h.call('GET', `/public/partners/${listed.ref}`)).body).toMatchObject({ partner_type: 'agency' })
    const ref = (await h.db.system((tx) => tx.row(`SELECT ref FROM core.organizations WHERE name = $1`, [HIDDEN.name])))!.ref
    expect((await h.call('GET', `/public/companies/${ref}`)).status).toBe(404)
  })
})

describe('teams and access', () => {
  it('each role can do only its own part', async () => {
    const sales = await join(partner, 'sales@p.test', 'member'), money = await join(partner, 'money@p.test', 'finance')
    const status = async (c: Client, m: string, p: string, b?: unknown) => (await c.req(m, p, b)).status
    expect(await status(sales, 'GET', '/partner/earnings')).toBe(403)
    expect(await status(sales, 'GET', '/insights')).toBe(403)
    expect(await status(sales, 'POST', '/partner/leads', h.lead(product.id))).toBe(201)
    expect(await status(money, 'GET', '/partner/earnings')).toBe(200)
    expect(await status(money, 'POST', '/partner/leads', h.lead(product.id))).toBe(403)
    for (const p of ['/desk/suppliers', `/desk/suppliers/${product.supplier.id}`, '/desk/products']) expect(await status(partner, 'GET', p)).toBe(403)
    expect(await status(sales, 'POST', '/account/team/invites', { email: 'x@y.test', role: 'admin' })).toBe(403)
    expect(await status(partner, 'GET', '/desk/admin')).toBe(403)
    expect(await status(partner, 'POST', '/work/demo-slots', { offerId: product.offerId, startsAt: later(5), minutes: 30, mode: 'online' })).toBe(403)
  })

  it('a note that names a colleague tells that colleague and nobody else', async () => {
    const deal = await h.deal(partner, product.id), kim = await join(partner, 'kim@p.test', 'member')
    await partner.ok('PUT', '/account/visibility', { memberSees: 'all' })
    const told = async (c: Client) => (await c.ok('GET', '/auth/notifications')).filter((n: Json) => /mentioned you/.test(n.title)).length
    await partner.ok('POST', `/account/deals/${deal}/comments`, { body: 'Please call them, @new person.' })
    await partner.ok('POST', `/account/deals/${deal}/comments`, { body: '@New Personage is someone else' })
    await partner.ok('POST', `/account/deals/${deal}/comments`, { body: 'No name here, new persons' })
    expect(await told(kim)).toBe(1)
    expect(await told(partner)).toBe(0)
    expect(await told(h.admin)).toBe(0)
  })

  it('a member sees and changes only what the owner allows', async () => {
    await partner.ok('PUT', '/account/visibility', { memberSees: 'own' })
    const deal = await h.deal(partner, product.id), kim = await h.login('kim@p.test')
    const ids = async (c: Client) => (await c.ok('GET', '/partner/deals')).map((d: Json) => d.id)
    expect(await ids(partner)).toContain(deal)
    expect(await ids(kim)).not.toContain(deal)
    expect((await kim.req('GET', `/partner/deals/${deal}`)).status).toBe(404)
    expect((await kim.req('POST', `/partner/deals/${deal}/activities`, { kind: 'note', summary: 'Not mine' })).status).toBe(404)
    expect((await kim.req('GET', '/partner/earnings')).status).toBe(403)
    expect((await kim.ok('GET', '/partner/home')).earnings).toEqual([])

    // In the same team, when the owner lets teams share.
    const people = (await partner.ok('GET', '/account/team')).members
    const id = (email: string) => people.find((x: Json) => x.email === email).id
    const boss = people.find((x: Json) => x.role === 'owner').id
    await partner.ok('POST', '/account/teams', { name: 'North' })
    const [team] = (await partner.ok('GET', '/account/team')).teams
    for (const who of [boss, id('kim@p.test')]) await partner.ok('PUT', `/account/team/${who}/group`, { teamId: team.id })
    expect(await ids(kim)).not.toContain(deal)
    await partner.ok('PUT', '/account/visibility', { memberSees: 'team' })
    expect(await ids(kim)).toContain(deal)

    // A suspended person is out at once, and back when restored.
    await partner.ok('PUT', `/account/team/${id('kim@p.test')}/status`, { status: 'suspended' })
    expect((await kim.req('GET', '/partner/deals')).status).toBe(401)
    await partner.ok('PUT', `/account/team/${id('kim@p.test')}/status`, { status: 'active' })
    expect((await (await h.login('kim@p.test')).req('GET', '/partner/deals')).status).toBe(200)
  })

  it('an admin cannot change an owner, and a partner always has one', async () => {
    const people = (await partner.ok('GET', '/account/team')).members, owner = people.find((x: Json) => x.role === 'owner')
    const second = await join(partner, 'second@p.test', 'admin')
    for (const [method, path, body] of [['PUT', `/account/team/${owner.id}`, { role: 'member' }], ['DELETE', `/account/team/${owner.id}`, undefined], ['PUT', `/account/team/${owner.id}/status`, { status: 'suspended' }]] as const)
      expect((await second.req(method, path, body)).status).toBe(422)
    expect((await partner.req('PUT', `/account/team/${owner.id}`, { role: 'admin' })).status).toBe(422)
    expect((await partner.req('POST', '/account/team/invites', { email: 'o@p.test', role: 'owner' })).status).toBe(422)
  })

  it('one person can hold a personal account and join one organization, and the two never mix', async () => {
    const register = (over: Json) => h.call('POST', '/auth/register', { kind: 'partner', accountType: 'individual', country: 'US', name: 'Ria Solo', password: 'test-password-1', ...over })
    expect((await register({ email: 'ria@solo.test' })).status).toBe(422) // terms not accepted
    await register({ email: 'ria@solo.test', acceptTerms: true, mobile: '+1 555 0100' })
    const ria = await h.login('ria@solo.test'), meNow = await ria.ok('GET', '/auth/me')
    expect(meNow).toMatchObject({ accountType: 'individual', role: 'owner', orgName: 'Ria Solo', phone: '+1 555 0100' })
    expect((await ria.req('POST', '/account/team/invites', { email: 'x@solo.test', role: 'member' })).status).toBe(422)

    const employer = await h.org('partner')
    await employer.ok('POST', '/account/team/invites', { email: 'ria@solo.test', role: 'member', validDays: 3 })
    const token = await mailed('ria@solo.test', 'join')
    expect((await h.call('GET', `/auth/invites/${token}`)).body).toMatchObject({ existing: true })
    expect((await h.call('POST', `/auth/invites/${token}`, { password: 'wrong-password' })).status).toBe(422)
    const joined = await h.call('POST', `/auth/invites/${token}`, { password: 'test-password-1' })
    expect(joined.status).toBeLessThan(300)

    const both = await h.login('ria@solo.test')
    const accounts = (await both.ok('GET', '/auth/me')).accounts
    expect(accounts.map((a: Json) => a.accountType)).toEqual(['individual', 'organization'])
    const [own, company] = accounts
    await both.ok('POST', '/auth/switch', { orgId: own.orgId })
    expect((await both.ok('GET', '/auth/me')).orgId).toBe(own.orgId)
    expect(await both.ok('GET', '/partner/deals')).toEqual([])
    expect((await both.ok('GET', '/account/team')).members).toHaveLength(1)
    await both.ok('POST', '/auth/switch', { orgId: company.orgId })
    expect((await both.ok('GET', '/auth/me')).role).toBe('member')
    expect((await both.req('POST', '/auth/switch', { orgId: meNow.accounts[0].orgId.replace(/.$/, (c: string) => (c === '0' ? '1' : '0')) })).status).toBe(404)

    // A second organization is refused.
    await h.call('POST', '/auth/register', { kind: 'partner', acceptTerms: true, accountType: 'organization', orgName: 'Other Co', country: 'US', name: 'Boss', email: 'boss@other.test', password: 'test-password-1' })
    const boss = await h.login('boss@other.test')
    expect((await boss.req('POST', '/account/team/invites', { email: 'ria@solo.test', role: 'member' })).status).toBe(422)
  })

  it('a declined invitation cannot be used', async () => {
    const employer = await h.org('partner')
    await employer.ok('POST', '/account/team/invites', { email: 'no@thanks.test', role: 'member' })
    const token = await mailed('no@thanks.test', 'join')
    expect((await h.call('POST', `/auth/invites/${token}/decline`)).status).toBe(204)
    expect((await h.call('POST', `/auth/invites/${token}`, { name: 'No', password: 'test-password-1' })).status).toBeGreaterThanOrEqual(400)
  })

  it('two-step sign-in asks for a code that works once, and devices can be signed out', async () => {
    const who = await h.org('partner', { email: 'safe@two.test' })
    const { secret } = await who.ok('POST', '/auth/two-step')
    const key = /Key: (\w+)/.exec(secret)![1]!, backup = secret.split(': ').at(-1).split(' ')[0]
    const login = (code?: string) => h.call('POST', '/auth/login', { email: 'safe@two.test', password: 'test-password-1', code }, undefined, { 'x-device': 'Chrome on Android' })
    expect((await login()).status).toBe(200) // not on until a first code is given
    expect((await who.req('POST', '/auth/two-step/confirm', { code: '000000x' })).status).toBe(422)
    await who.ok('POST', '/auth/two-step/confirm', { code: codeAt(key, stepOf(Date.now()) - 1) })
    expect((await login()).body).toMatchObject({ needCode: true })
    expect((await login(codeAt(key, stepOf(Date.now()) - 1))).status).toBe(401) // already used
    expect((await login(codeAt(key, stepOf(Date.now())))).status).toBe(200)
    expect((await login(backup)).status).toBe(200)
    expect((await login(backup)).status).toBe(401)

    const seen = await who.ok('GET', '/auth/security')
    expect(seen.twoStep).toBe(true)
    expect(seen.signIns.map((s: Json) => s.ok)).toContain(false)
    const other = seen.sessions.find((s: Json) => !s.here && s.device === 'Chrome on Android')
    expect((await partner.req('DELETE', `/auth/sessions/${other.id}`)).status).toBe(404)
    await who.ok('DELETE', `/auth/sessions/${other.id}`)
    await who.ok('POST', '/auth/sessions/others')
    expect((await who.ok('GET', '/auth/security')).sessions).toHaveLength(1)
    expect((await who.ok('GET', '/auth/my-data')).profile.email).toBe('safe@two.test')
  })

  it('a suspended account is told why and can ask to come back', async () => {
    const who = await h.org('partner')
    expect((await who.req('POST', '/account/reactivation', { reason: 'Please' })).status).toBe(422)
    await h.admin.ok('POST', `/desk/organizations/${who.id}/suspend`, { reason: 'Licence has expired' })
    expect((await who.ok('GET', '/auth/me')).statusReason).toBe('Licence has expired')
    await who.ok('POST', '/account/reactivation', { reason: 'New licence sent' })
    expect((await who.req('POST', '/account/reactivation', { reason: 'Again' })).status).toBe(422)
    await h.admin.ok('POST', `/desk/organizations/${who.id}/approve`)
    expect(await who.ok('GET', '/auth/me')).toMatchObject({ orgStatus: 'active', statusReason: null })
    await who.ok('POST', '/account/closing', { reason: 'Stopping the business' })
    await who.ok('DELETE', '/account/closing')
  })

  it('a referral keeps one permanent record, and a typed code belongs to the member who owns it', async () => {
    const slug = (await h.db.system((tx) => tx.row(`SELECT slug FROM core.products WHERE id = $1`, [product.id])))!.slug
    const ask = (over: Json) => h.call('POST', '/public/enquiries', { product: slug, companyName: 'Code Buyer', country: 'US', contactName: 'Cy', contactEmail: 'cy@buyer.test', message: 'Tell me more', consent: true, ...over })
    const kim = await h.login('kim@p.test'), codes = (await kim.ok('GET', '/partner/links')).codes
    const mine = codes.find((c: Json) => c.mine).code
    expect((await ask({ referralCode: 'NOSUCH00' })).status).toBe(422)
    expect((await ask({ referralCode: mine.toLowerCase() })).status).toBe(201)
    expect((await kim.ok('GET', '/partner/prospects')).prospects.map((x: Json) => x.name)).toContain('Code Buyer')

    const deal = await h.deal(partner, product.id)
    const lead = (await partner.ok('GET', '/partner/leads')).find((l: Json) => l.deal_id === deal)
    const [record] = await partner.ok('GET', `/partner/attributions/${lead.id}`)
    expect(record).toMatchObject({ lead_ref: lead.ref, came_by: 'registered', terms_version: expect.any(Number) })
    expect(await rival.ok('GET', `/partner/attributions/${lead.id}`)).toEqual([])
    await expect(h.db.system((tx) => tx.rows(`UPDATE core.attributions SET team_name = 'x'`))).rejects.toThrow(/permission denied/)
  })

  it('a product that is not available takes no new links, leads or enquiries, and favourites are each person\'s own', async () => {
    await partner.ok('PUT', `/partner/favourites/${product.id}`, { on: true })
    const favourite = async (c: Client) => (await c.ok('GET', '/partner/products')).products.find((x: Json) => x.id === product.id).favourite
    expect(await favourite(partner)).toBe(true)
    expect(await favourite(await h.login('kim@p.test'))).toBe(false)
    const link = await partner.ok('POST', '/partner/links', { productId: product.id, campaign: 'Before the pause' })
    await h.admin.ok('PUT', `/desk/products/${product.id}/availability`, { availability: 'paused' })
    expect((await partner.req('POST', '/partner/links', { productId: product.id, campaign: 'After' })).status).toBe(422)
    expect((await h.call('GET', `/public/links/${link.code}`)).body).toEqual({ broken: 'unavailable' })
    expect((await partner.ok('GET', '/partner/products')).products.find((x: Json) => x.id === product.id).availability).toBe('paused')
    await h.admin.ok('PUT', `/desk/products/${product.id}/availability`, { availability: 'active' })
    const old = await partner.ok('POST', '/partner/links', { productId: product.id, campaign: 'Ended', endsOn: '2020-01-01' })
    expect((await h.call('GET', `/public/links/${old.code}`)).body).toEqual({ broken: 'expired' })
    const seen = (await partner.ok('GET', '/partner/links')).links.find((l: Json) => l.code === old.code)
    expect([seen.late_visits, seen.visits]).toEqual([1, 0])
  })

  it('partners are warned once before a campaign ends, and again if it is extended', async () => {
    h.now = new Date() // The screen's state follows the database's own date.
    const day = (n: number) => later(n).slice(0, 10)
    const body = { productId: product.id, title: 'Short offer', terms: 'New customers', startsOn: day(0), endsOn: day(5) }
    await h.admin.ok('POST', '/desk/campaigns', body)
    const told = async () => (await partner.ok('GET', '/auth/notifications')).filter((n: Json) => /ends within a week/.test(n.title)).length
    await h.sweep(); await h.sweep()
    expect(await told()).toBe(1)
    const [c] = (await h.admin.ok('GET', '/desk/campaigns')).campaigns
    await h.admin.ok('PUT', `/desk/campaigns/${c.id}`, { ...body, endsOn: day(6) })
    await h.sweep()
    expect(await told()).toBe(2)
    expect((await partner.ok('GET', '/partner/campaigns'))[0]).toMatchObject({ title: 'Short offer', state: 'open' })
  })

  it('a coordinator cannot touch money or the rules', async () => {
    await h.admin.ok('POST', '/desk/staff', { email: 'co@platform.test', role: 'coordinator' })
    await h.call('POST', `/auth/invites/${await mailed('co@platform.test', 'join')}`, { name: 'Co', password: 'test-password-1' })
    const co = await h.login('co@platform.test')
    for (const [m, p, b] of [['PUT', '/desk/settings', { key: 'min_margin_bps', value: 0 }], ['POST', '/desk/payouts', {}], ['POST', '/desk/plans', { kind: 'partner', name: 'X', monthly: '1', currency: 'USD' }], ['POST', '/desk/tax-rates', { country: 'US', rateBps: 0, note: 'x' }], ['POST', '/desk/staff', { email: 'z@z.test', role: 'admin' }], ['PUT', `/desk/organizations/${partner.id}/terms`, { planId: partner.id, withholdingBps: 0 }]] as const) expect((await co.req(m, p, b)).status, p).toBe(403)
    expect((await co.req('GET', '/insights/export/ledger')).status).toBe(422)
    expect((await co.req('GET', '/desk/quotes')).status).toBe(200)
  })

  it('a used link, a removed person and a revoked key stop working', async () => {
    const token = await mailed('sales@p.test', 'join')
    expect((await h.call('POST', `/auth/invites/${token}`, { name: 'Again', password: 'test-password-1' })).status).toBeGreaterThanOrEqual(400)
    const sales = await h.login('sales@p.test')
    const person = (await partner.ok('GET', '/account/team')).members.find((x: Json) => x.email === 'sales@p.test')
    await partner.ok('DELETE', `/account/team/${person.id}`)
    expect((await sales.req('GET', '/partner/home')).status).toBe(401)

    expect(await partner.no('POST', '/account/api-keys', { name: 'Site' })).toMatch(/plan/)
    const org = await h.admin.ok('GET', `/desk/organizations/${partner.id}`)
    await h.admin.ok('PUT', `/desk/organizations/${partner.id}/terms`, { planId: org.plans.find((p: Json) => p.api_access).id, withholdingBps: 1000 })
    const { key } = await partner.ok('POST', '/account/api-keys', { name: 'Site' })
    expect((await h.call('GET', '/partner/home', undefined, key)).status).toBe(200)
    const [k] = (await partner.ok('GET', '/account/integrations')).keys
    await partner.ok('DELETE', `/account/api-keys/${k.id}`)
    expect((await h.call('GET', '/partner/home', undefined, key)).status).toBe(401)
  })

  it('a new password ends old sessions, and the link works once', async () => {
    const old = await h.login('money@p.test')
    await h.call('POST', '/auth/forgot', { email: 'money@p.test' })
    expect((await h.call('POST', '/auth/forgot', { email: 'nobody@p.test' })).status).toBe(204)
    const token = await mailed('money@p.test', 'reset')
    expect((await h.call('POST', `/auth/reset/${token}`, { password: 'another-password' })).status).toBe(204)
    expect((await h.call('POST', `/auth/reset/${token}`, { password: 'third-password-1' })).status).toBeGreaterThanOrEqual(400)
    expect((await old.req('GET', '/auth/me')).status).toBe(401)
  })
})

describe('partner teams', () => {
  it('pay the lead partner from the same commission, for one level only', async () => {
    await rival.ok('POST', '/account/team/partners', { email: 'junior@j.test', overrideBps: 2000 })
    await h.call('POST', `/auth/invites/${await mailed('junior@j.test', 'join')}`, { name: 'Junior', password: 'test-password-1', orgName: 'Junior Sales', country: 'US' })
    const id = (await h.db.system((tx) => tx.row(`SELECT id FROM core.organizations WHERE name = 'Junior Sales'`)))!.id
    await h.admin.ok('POST', `/desk/organizations/${id}/approve`)
    const junior = await h.login('junior@j.test')
    expect(await junior.no('POST', '/account/team/partners', { email: 'third@j.test', overrideBps: 1000 })).toBeTruthy()
    await h.join(junior, product.id)
    const deal = await h.deal(junior, product.id)
    await h.pay((await h.win(deal)).customerToken)
    const earned = async (c: Client) => (await c.ok('GET', '/partner/earnings')).items.filter((i: Json) => i.opportunity_id === deal).map((i: Json) => i.amount_minor)
    expect(await earned(junior)).toEqual(['8000'])
    expect(await earned(rival)).toEqual(['2000'])
    // The lead partner sees the result, not the customer's contact details.
    expect((await rival.ok('GET', `/partner/deals/${deal}`)).deal.contact_email).toBeNull()
    await h.checkBooks()
  })
})

describe('money that waits', () => {
  it('step commission, plan fee, withholding, chargeback and payout conditions keep the books exact', async () => {
    const p = await h.product({ supplier: product.supplier, product: { commission: [{ key: 'lifetime', kind: 'percent', rateBps: 1000, triggers: ['first_sale', 'recurring'] }, { key: 'demo', kind: 'milestone', stage: 'demo', amount: '20' }] } })
    await h.join(partner, p.id)
    const deal = await h.deal(partner, p.id)
    expect(await h.admin.no('POST', `/desk/deals/${deal}/milestones`, { key: 'demo' })).toMatch(/not reached/)
    await h.admin.ok('POST', `/desk/deals/${deal}/stage`, { to: 'qualified', evidence: { need: 'Yes' } })
    await h.admin.ok('POST', `/desk/deals/${deal}/stage`, { to: 'demo_done', evidence: { demoDate: '2026-01-01', outcome: 'Good' } })
    await h.admin.ok('POST', `/desk/deals/${deal}/milestones`, { key: 'demo' })
    expect(await h.admin.no('POST', `/desk/deals/${deal}/milestones`, { key: 'demo' })).toMatch(/already/)
    await h.checkBooks()

    const { customerToken, orderId } = await h.win(deal)
    await h.pay(customerToken)
    await h.admin.ok('POST', `/desk/orders/${orderId}/delivered`, {})
    h.advance(31); await h.sweep(); await h.checkBooks()

    await h.admin.ok('PUT', '/desk/settings', { key: 'payout_needs_account', value: 1 })
    expect((await h.admin.ok('POST', '/desk/payouts', {})).created).toBe(0)
    const bank = { method: 'bank', holder: 'Org', institution: 'Bank', country: 'US', accountNumber: '12345678901' }
    await partner.ok('POST', '/account/payout-accounts', bank)
    await h.admin.ok('POST', `/desk/suppliers/${product.supplier.id}/accounts`, bank)
    expect((await h.admin.req('GET', `/desk/suppliers/${product.supplier.id}`)).text).not.toContain('12345678901')
    const detail = await h.admin.req('GET', `/desk/organizations/${partner.id}`)
    expect(detail.text).not.toContain('12345678901')
    const [account] = detail.body.payoutAccounts
    expect((await h.admin.ok('POST', `/desk/payout-accounts/${account.id}/reveal`)).accountNumber).toBe('12345678901')
    await h.admin.ok('POST', `/desk/payout-accounts/${account.id}/decision`, { status: 'verified' })
    await partner.ok('PUT', '/account/payout-schedule', { schedule: 'on_request' })
    expect((await h.admin.ok('POST', '/desk/payouts', {})).created).toBe(0)
    await partner.ok('POST', '/account/payout-requests')
    await h.admin.ok('POST', '/desk/payout-minimums', { currency: 'USD', minimum: '100000' })
    expect((await h.admin.ok('POST', '/desk/payouts', {})).created).toBe(0)
    await h.admin.ok('POST', '/desk/payout-minimums', { currency: 'USD', minimum: '10' })
    await h.admin.ok('PUT', '/desk/settings', { key: 'payout_two_people', value: 1 })
    expect((await h.admin.ok('POST', '/desk/payouts', {})).created).toBe(1)
    const po = (await h.admin.ok('GET', '/desk/money')).payouts.find((x: Json) => x.status === 'processing')
    expect(BigInt(po.tax_minor)).toBe(BigInt(po.amount_minor) / 10n)
    expect(await h.admin.no('POST', `/desk/payouts/${po.id}/settle`, { status: 'paid', bankReference: 'B1' })).toMatch(/Someone else/)
    await h.admin.ok('PUT', '/desk/settings', { key: 'payout_two_people', value: 0 })
    await h.admin.ok('POST', `/desk/payouts/${po.id}/settle`, { status: 'paid', bankReference: 'B1' })
    await h.checkBooks()

    const [invoice] = (await h.admin.ok('GET', `/desk/deals/${deal}`)).invoices.filter((i: Json) => i.status === 'paid')
    await h.admin.ok('POST', `/desk/invoices/${invoice.id}/chargeback`, { amount: '1000', fee: '15', reason: 'Bank dispute' })
    await h.checkBooks()
    // The commission had been paid, so the partner's next payout is reduced by it.
    expect((await partner.ok('GET', '/partner/earnings')).items.some((i: Json) => i.amount_minor === '-10000')).toBe(true)
  })

  it('a disputed commission stops until the desk decides, and a decision can be appealed once', async () => {
    const deal = await h.deal(partner, product.id)
    await h.pay((await h.win(deal)).customerToken)
    const [item] = (await partner.ok('GET', '/partner/earnings')).items.filter((i: Json) => i.opportunity_id === deal)
    const t = await partner.ok('POST', '/account/tickets', { kind: 'commission_dispute', subject: 'Wrong amount', body: 'I expected more', payableId: item.id })
    const state = async () => (await partner.ok('GET', '/partner/earnings')).items.find((i: Json) => i.id === item.id).status
    expect(await state()).toBe('disputed')
    expect(await rival.no('POST', '/account/tickets', { kind: 'commission_dispute', subject: 'x', body: 'y', payableId: item.id })).toMatch(/not found/i)
    expect(await partner.no('POST', '/account/tickets', { kind: 'appeal', subject: 'a', body: 'b', appealsId: t.id })).toMatch(/once a decision/)
    await h.admin.ok('POST', `/desk/payables/${item.id}/hold`, { status: 'resume', reason: 'Amount is right' })
    await h.admin.ok('POST', `/desk/tickets/${t.id}/resolve`, { resolution: 'The rate is 10%.' })
    expect(await state()).not.toBe('disputed')
    const appeal = { kind: 'appeal', subject: 'Please check again', body: 'b', appealsId: t.id }
    await partner.ok('POST', '/account/tickets', appeal)
    expect(await partner.no('POST', '/account/tickets', appeal)).toMatch(/already/)
  })
})

describe('administration', () => {
  it('checks documents, protects templates and hides customers\' private links', async () => {
    await partner.ok('POST', '/account/verification', { label: 'Certificate', mime: 'application/pdf', data: Buffer.from('%PDF-1.4 test').toString('base64') })
    expect(await h.admin.no('POST', `/desk/organizations/${partner.id}/verification`, { status: 'rejected' })).toMatch(/missing/)
    await h.admin.ok('POST', `/desk/organizations/${partner.id}/verification`, { status: 'verified' })
    expect((await partner.ok('GET', '/account')).account.verification).toBe('verified')
    expect((await h.admin.ok('GET', '/desk/home')).tasks.some((t: Json) => t.kind === 'verify_organization')).toBe(false)
    expect(await h.admin.no('PUT', '/desk/templates/quote', { subject: 'Quote', body: 'No address' })).toMatch(/link/)
    expect((await h.admin.req('GET', '/desk/admin')).text).not.toMatch(/\/c\/[\w-]{20,}/)
  })

  it('a custom sales process can be used for a product', async () => {
    const { key } = await h.admin.ok('POST', '/desk/workflows', { name: 'Short sale', steps: [{ label: 'Talk', type: 'open' }, { label: 'Fit', type: 'qualified', requires: ['Need'] }, { label: 'Offer', type: 'proposal' }] })
    const p = await h.product({ supplier: product.supplier, product: { workflow: key } })
    await h.join(rival, p.id)
    const { deal } = await rival.ok('GET', `/partner/deals/${await h.deal(rival, p.id)}`)
    expect(deal.workflow.map((s: Json) => s.label)).toEqual(expect.arrayContaining(['Talk', 'Offer']))
  })
})
