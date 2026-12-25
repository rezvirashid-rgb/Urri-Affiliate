import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Client, Harness, type Json, PASSWORD } from './harness.ts'

const h = new Harness()
beforeAll(() => h.start('partner_platform_test_shares'))
afterEach(() => h.checkBooks())
afterAll(() => h.stop())

const today = () => h.now.toISOString().slice(0, 10)
async function join(owner: Client, email: string, role: string): Promise<Client> {
  const { link } = await owner.ok('POST', '/account/team/invites', { email, role })
  const r = await h.call('POST', `/auth/invites/${link.split('/').pop()}`, { name: email.split('@')[0], password: PASSWORD })
  return new Client(h, r.body.token)
}

describe('member shares', () => {
  it('are approved by a second person, recorded beside the commission, and never change what the platform pays', async () => {
    const { id: product } = await h.product({ offer: { billing: 'one_time' }, product: { commission: [{ key: 'sale', kind: 'percent', rateBps: 1000, triggers: ['first_sale'] }] } })
    const owner = await h.partnerFor(product)
    const admin = await join(owner, 'second@shares.test', 'admin'), seller = await join(owner, 'seller@shares.test', 'member'), other = await join(owner, 'other@shares.test', 'member')

    expect(await owner.no('POST', '/partner/share-rules', { kind: 'percent', shareBps: 6000, startsOn: '2000-01-01' })).toMatch(/later day/)
    expect((await seller.req('POST', '/partner/share-rules', { kind: 'percent', shareBps: 9000, startsOn: today() })).status).toBe(403)
    await owner.ok('POST', '/partner/share-rules', { kind: 'percent', shareBps: 3333, startsOn: today() })
    const [waiting] = (await owner.ok('GET', '/partner/shares')).rules
    // A waiting rule is not shown to members, and its author cannot wave it through.
    expect((await seller.ok('GET', '/partner/shares')).rules).toEqual([])
    expect(await owner.no('POST', `/partner/share-rules/${waiting.id}/decision`, { approve: 'yes', password: PASSWORD })).toMatch(/Another owner or admin/)
    const trial = (await owner.ok('GET', '/partner/shares?sample=100.01&currency=USD')).preview
    expect(trial.rows.find((r: Json) => r.name === 'seller')).toMatchObject({ now_minor: '0', new_minor: '3333' })
    await admin.ok('POST', `/partner/share-rules/${waiting.id}/decision`, { approve: 'yes' })

    const deal = await h.deal(seller, product)
    const { orderId, customerToken } = await h.win(deal)
    await h.pay(customerToken)

    // $1,000 at 10% is $100 to the organization, of which 33.33% is the seller's. Odd cents stay with the organization.
    expect((await owner.ok('GET', '/partner/earnings')).items[0].amount_minor).toBe('10000')
    expect((await seller.ok('GET', '/partner/shares')).shares).toMatchObject([{ amount_minor: '3333', mine: true }])
    expect((await other.ok('GET', '/partner/shares')).shares).toEqual([])
    expect((await seller.req('GET', '/partner/earnings')).status).toBe(403)

    const invoice = (await h.admin.ok('GET', `/desk/deals/${deal}`)).invoices[0]
    await h.admin.ok('POST', `/desk/invoices/${invoice.id}/refund`, { amount: '500', reason: 'Half returned' })
    expect((await seller.ok('GET', '/partner/shares')).balances).toMatchObject([{ total_minor: '1667' }])
    expect(orderId).toBeTruthy()
  })

  it('need the password where there is no second approver, and are refused to a personal account', async () => {
    const solo = await h.org('partner')
    await solo.ok('POST', '/partner/share-rules', { kind: 'fixed', amount: '25', currency: 'USD', startsOn: today() })
    const [rule] = (await solo.ok('GET', '/partner/shares')).rules
    expect(await solo.no('POST', `/partner/share-rules/${rule.id}/decision`, { approve: 'yes', password: 'wrong-password' })).toMatch(/incorrect/)
    await solo.ok('POST', `/partner/share-rules/${rule.id}/decision`, { approve: 'yes', password: PASSWORD })
    const person = await h.org('partner', { accountType: 'individual' })
    expect(await person.no('POST', '/partner/share-rules', { kind: 'percent', shareBps: 1000, startsOn: today() })).toMatch(/no members/)
  })
})

describe('levels, leader incentive, payments and leaving', () => {
  it('raises the share after wins, pays the leader from the rest, records payments and keeps what is owed after someone leaves', async () => {
    const { id: product } = await h.product({ offer: { billing: 'one_time' }, product: { slug: 'levels', commission: [{ key: 'sale', kind: 'percent', rateBps: 1000, triggers: ['first_sale'] }] } })
    const owner = await h.partnerFor(product)
    await h.db.system((tx) => tx.rows(`UPDATE core.plans SET max_team = NULL WHERE kind = 'partner'`))
    const admin = await join(owner, 'admin@levels.test', 'admin'), boss = await join(owner, 'boss@levels.test', 'leader'), seller = await join(owner, 'star@levels.test', 'member')
    const approveAll = async () => { for (const r of (await owner.ok('GET', '/partner/shares')).rules.filter((r: Json) => r.status === 'waiting')) await admin.ok('POST', `/partner/share-rules/${r.id}/decision`, { approve: 'yes' }) }
    const people = (await owner.ok('GET', '/account/team')).members, id = (email: string) => people.find((m: Json) => m.email === email).id
    await owner.ok('POST', '/account/teams', { name: 'North', leaderId: id('boss@levels.test') })
    const [team] = (await owner.ok('GET', '/account/team')).teams
    await owner.ok('PUT', `/account/team/${id('star@levels.test')}/group`, { teamId: team.id })

    expect(await owner.no('POST', '/partner/share-rules', { kind: 'tiered', shareBps: 2000, basis: 'wins', startsOn: today() })).toMatch(/at least one level/)
    await owner.ok('POST', '/partner/share-rules', { kind: 'tiered', shareBps: 2000, basis: 'wins', tier1From: '1', tier1Bps: 5000, startsOn: today() })
    await owner.ok('POST', '/partner/share-rules', { forLeader: true, kind: 'percent', shareBps: 1000, startsOn: today() })
    await approveAll()
    expect(await owner.no('POST', '/partner/share-rules', { forLeader: true, kind: 'percent', shareBps: 6000, startsOn: today() })).toMatch(/more than 100%/)

    const orders: string[] = []
    const sell = async (name: string) => { const deal = await h.deal(seller, product, { companyName: name, contactEmail: `buyer@${name.toLowerCase()}.example`, website: `https://${name.toLowerCase()}.example` }); h.advance(0.01); const won = await h.win(deal); await h.pay(won.customerToken); orders.push(won.orderId); h.advance(0.01) }
    await sell('Alpha')
    await sell('Bravo')
    // The first referral earns the starting 20%, the second was made after one win and earns 50%.
    expect((await seller.ok('GET', '/partner/shares')).shares.map((s: Json) => s.amount_minor).sort()).toEqual(['2000', '5000'])
    expect((await boss.ok('GET', '/partner/shares')).shares).toMatchObject([{ amount_minor: '1000', as_leader: true }, { amount_minor: '1000', as_leader: true }])

    // Nothing is owed until the commission is released to the organization.
    const pay = (amount: string) => owner.req('POST', '/partner/member-payments', { userId: id('star@levels.test'), amount, currency: 'USD', paidOn: today(), reference: 'TRX-1' })
    expect((await pay('1')).body.message).toMatch(/Nothing is owed/)
    for (const order of orders) await h.admin.ok('POST', `/desk/orders/${order}/delivered`, {})
    h.advance(40)
    await h.sweep()
    expect((await pay('80')).body.message).toMatch(/at most/)
    expect((await pay('30')).status).toBe(204)
    expect((await owner.ok('GET', '/partner/shares')).balances.find((b: Json) => b.member === 'star')).toMatchObject({ total_minor: '7000', paid_minor: '3000', owed_minor: '4000', here: true })
    expect((await seller.ok('GET', '/partner/shares')).balances).toHaveLength(1)

    await seller.ok('POST', '/account/leave', { password: PASSWORD })
    expect((await seller.req('GET', '/partner/shares')).status).toBe(401)
    expect((await owner.ok('GET', '/partner/shares')).balances.find((b: Json) => b.member === 'star')).toMatchObject({ owed_minor: '4000', here: false })
    expect((await pay('40')).status).toBe(204)
  })
})

describe('the rule for members who leave', () => {
  it('can stop new shares on referrals made after it was set, and is shown before joining', async () => {
    const { id: product } = await h.product({ offer: { billing: 'one_time' }, product: { slug: 'leaving', commission: [{ key: 'sale', kind: 'percent', rateBps: 1000, triggers: ['first_sale'] }] } })
    const owner = await h.partnerFor(product)
    await owner.ok('PUT', '/partner/exit-rule', { keepPending: 'no' })
    const { link } = await owner.ok('POST', '/account/team/invites', { email: 'brief@leave.test', role: 'member' })
    expect((await h.call('GET', `/auth/invites/${link.split('/').pop()}`)).body).toMatchObject({ shares: true, keep_pending: false })
    const seller = new Client(h, (await h.call('POST', `/auth/invites/${link.split('/').pop()}`, { name: 'Brief', password: PASSWORD })).body.token)
    await owner.ok('POST', '/partner/share-rules', { kind: 'percent', shareBps: 5000, startsOn: today() })
    const [rule] = (await owner.ok('GET', '/partner/shares')).rules
    await owner.ok('POST', `/partner/share-rules/${rule.id}/decision`, { approve: 'yes', password: PASSWORD })
    h.advance(0.01)
    const deal = await h.deal(seller, product, { companyName: 'Charlie', contactEmail: 'buyer@charlie.example', website: 'https://charlie.example' })
    await seller.ok('POST', '/account/leave', { password: PASSWORD })
    await h.pay((await h.win(deal)).customerToken)
    expect((await owner.ok('GET', '/partner/shares')).shares).toEqual([])
  })
})

describe('units, roles and handing over', () => {
  it('keeps a lead with whoever registered it while a colleague looks after it, and applies custom roles, exceptions and product lists', async () => {
    const { id: product } = await h.product({ offer: { billing: 'one_time' }, product: { slug: 'structure', commission: [{ key: 'sale', kind: 'percent', rateBps: 1000, triggers: ['first_sale'] }] } })
    const { id: second } = await h.product({ offer: { billing: 'one_time' }, product: { slug: 'structure-two' } })
    const owner = await h.partnerFor(product, second)
    await h.db.system((tx) => tx.rows(`UPDATE core.plans SET max_team = NULL WHERE kind = 'partner'`))

    const list = 'email,role\nhead@units.test,Team leader\none@units.test\ntwo@units.test,member\none@units.test\nbad,member'
    const checked = await owner.ok('POST', '/account/team/invite-list', { sheet: list, send: true })
    expect(checked.sent).toBe(0)
    expect(checked.rows.map((r: Json) => r.errors.length)).toEqual([0, 0, 0, 1, 1])
    expect((await owner.ok('GET', '/account/team')).invites).toHaveLength(0)

    const head = await join(owner, 'head@units.test', 'leader'), one = await join(owner, 'one@units.test', 'member'), two = await join(owner, 'two@units.test', 'member'), boss = await join(owner, 'boss@units.test', 'admin')
    const team = async () => owner.ok('GET', '/account/team'), id = async (email: string) => (await team()).members.find((m: Json) => m.email === email).id
    await owner.ok('POST', '/account/teams', { name: 'Sales', kind: 'department', leaderId: await id('head@units.test') })
    const sales = (await team()).teams[0]
    await owner.ok('POST', '/account/teams', { name: 'North', parentId: sales.id })
    const north = (await team()).teams.find((t: Json) => t.name === 'North')
    expect(await owner.no('PUT', `/account/teams/${sales.id}`, { name: 'Sales', parentId: north.id })).toMatch(/inside itself/)
    await owner.ok('PUT', `/account/team/${await id('one@units.test')}/group`, { teamId: north.id })
    await owner.ok('PUT', `/account/team/${await id('two@units.test')}/group`, { teamId: north.id })

    // The leader of the unit above sees the leads of the units inside it, and can hand one over.
    await h.deal(one, product, { companyName: 'Delta', contactEmail: 'buyer@delta.example', website: 'https://delta.example' })
    const [lead] = await head.ok('GET', '/partner/leads')
    expect(lead.company_name).toBe('Delta')
    expect(await two.ok('GET', '/partner/leads')).toEqual([])
    expect((await one.req('PUT', `/partner/leads/${lead.id}/owner`, { userId: await id('one@units.test') })).status).toBe(422)
    await head.ok('PUT', `/partner/leads/${lead.id}/owner`, { userId: await id('two@units.test') })
    expect((await two.ok('GET', '/partner/leads'))[0]).toMatchObject({ handler: 'two', registrar: 'one' })
    expect(await one.ok('GET', '/partner/leads')).toHaveLength(1)

    // A unit's product list applies to the units inside it.
    await owner.ok('PUT', `/account/teams/${sales.id}/products`, { productIds: [second] })
    expect(await one.no('POST', '/partner/links', { productId: product, campaign: 'Spring' })).toMatch(/Your team does not promote/)

    // A custom role, and one exception on top of it. A removal wins over a grant.
    await owner.ok('POST', '/account/roles', { name: 'Bookkeeper', actions: ['money', 'insights'] })
    const role = (await team()).customRoles[0]
    expect((await boss.req('POST', '/account/roles', { name: 'Other', actions: ['money'] })).status).not.toBe(204)
    await owner.ok('PUT', `/account/team/${await id('two@units.test')}/custom-role`, { role: role.id })
    expect((await two.ok('GET', '/auth/me')).can).toEqual(['money', 'insights'])
    expect((await two.req('GET', '/partner/earnings')).status).toBe(200)
    await owner.ok('PUT', `/account/team/${await id('two@units.test')}/exceptions`, { granted: ['leads', 'money'], removed: ['money'] })
    expect((await two.ok('GET', '/auth/me')).can).toEqual(['leads', 'insights'])
    expect((await two.req('GET', '/partner/earnings')).status).toBe(403)

    expect(await owner.no('POST', `/account/roles/${role.id}/delete`, {})).toMatch(/1 person has this role/)
    await owner.ok('POST', `/account/roles/${role.id}/delete`, { replacement: 'member' })
    const history = await owner.ok('GET', '/account/team/history')
    expect(history.find((e: Json) => e.summary === 'Lead handed to a colleague')).toMatchObject({ before: 'one', after: 'two', about: 'Delta' })
    expect(history.find((e: Json) => e.summary === 'Team role changed' && e.after === 'Team member')).toMatchObject({ before: 'Bookkeeper', about: 'two' })
  })
})

describe('campaigns', () => {
  it('are joined with approval, fix their rate on the referral, count towards a target and pay at that rate', async () => {
    const { id: product } = await h.product({ offer: { billing: 'one_time' }, product: { slug: 'campaign', commission: [{ key: 'sale', kind: 'percent', rateBps: 1000, triggers: ['first_sale'] }] } })
    const owner = await h.partnerFor(product)
    // The screens judge dates by the real calendar, so the campaign ends far ahead of it.
    const later = '2099-01-01'
    const campaign = { productId: product, title: 'Launch', terms: 'Terms', startsOn: today(), endsOn: later, needsApproval: true, maxPartners: 1, rateBps: 1500, targetKind: 'leads', targetCount: 2 }
    expect(await h.admin.no('POST', '/desk/campaigns', { ...campaign, rateBps: 9000 })).toMatch(/Margin too low/)
    await h.admin.ok('POST', '/desk/campaigns', campaign)
    const [before] = await owner.ok('GET', '/partner/campaigns')
    expect(before).toMatchObject({ applies: null, join_status: null, progress: 0, target: 2 })

    await owner.ok('POST', `/partner/campaigns/${before.id}/join`, {})
    const [request] = (await h.admin.ok('GET', '/desk/campaigns')).joins
    await h.admin.ok('POST', `/desk/campaigns/${before.id}/joins/${request.org_id}`, { approve: 'yes' })
    const deal = await h.deal(owner, product, { companyName: 'Echo', contactEmail: 'buyer@echo.example', website: 'https://echo.example' })
    // Changing the campaign later does not change the rate already fixed on the referral.
    await h.admin.ok('PUT', `/desk/campaigns/${before.id}`, { ...campaign, rateBps: 1200 })
    expect((await owner.ok('GET', '/partner/leads'))[0]).toMatchObject({ campaign_title: 'Launch', campaign_bps: 1500 })
    expect((await owner.ok('GET', '/partner/campaigns'))[0]).toMatchObject({ applies: true, progress: 1 })
    await h.pay((await h.win(deal)).customerToken)
    expect((await owner.ok('GET', '/partner/earnings')).items[0]).toMatchObject({ amount_minor: '15000' })

    const other = await h.partnerFor(product)
    expect(await other.no('POST', `/partner/campaigns/${before.id}/join`, {})).toMatch(/no places left/)
  })

  it('tell sellers when material is replaced', async () => {
    const { id: product } = await h.product({ product: { slug: 'material' } })
    const owner = await h.partnerFor(product)
    const first = await h.admin.ok('POST', `/desk/products/${product}/content`, { kind: 'brochure', title: 'Old price list', body: 'Old' })
    await h.admin.ok('POST', `/desk/content/${first.id}/version`, { title: 'New price list', body: 'New' })
    const items = (await owner.ok('GET', '/partner/library')).items.filter((i: Json) => i.kind === 'brochure')
    expect(items).toMatchObject([{ title: 'New price list', updated: true }])
  })
})

describe('reports', () => {
  it('follow the chosen dates, compare people, reconcile money, keep a monthly target and export a workbook', async () => {
    const { id: product } = await h.product({ offer: { billing: 'one_time' }, product: { slug: 'reports', commission: [{ key: 'sale', kind: 'percent', rateBps: 1000, triggers: ['first_sale'] }] } })
    const owner = await h.partnerFor(product)
    const deal = await h.deal(owner, product, { companyName: '=Formula', contactEmail: 'buyer@golf.example', website: 'https://golf.example' })
    await h.pay((await h.win(deal)).customerToken)
    const all = await owner.ok('GET', '/insights/performance')
    expect(all.funnel).toMatchObject({ clicks: 0, referrals: 1, accepted: 1, won: 1 })
    expect(all.members).toMatchObject([{ referrals: 1, won: 1, commission: '10000' }])
    expect(all.channels).toMatchObject([{ channel: 'Registered without a link', referrals: 1 }])
    expect((await owner.ok('GET', '/insights/performance?from=2000-01-01&to=2000-12-31')).funnel).toMatchObject({ referrals: 0 })
    expect(await owner.no('GET', '/insights/performance?from=2027-01-01&to=2026-01-01')).toMatch(/after the last/)
    expect((await owner.ok('GET', '/insights/reconciliation')).platform).toMatchObject([{ currency: 'USD', earned: '10000', waiting: '10000', withdrawn: '0' }])
    await owner.ok('PUT', '/insights/target', { count: 3 })
    expect((await owner.ok('GET', '/insights/target'))).toMatchObject({ current: 3, months: [{ done: 1 }] })
    const file = await owner.req('GET', '/insights/export/referrals?format=xlsx')
    expect(file.status).toBe(200)
    expect((await owner.req('GET', '/insights/export/referrals?from=2000-01-01&to=2000-12-31')).status).toBe(200)
  })
})

describe('support requests', () => {
  it('take safe attachments, show their stage, can be escalated once when late and reopened within a week', async () => {
    const { id: product } = await h.product({ product: { slug: 'support' } })
    const owner = await h.partnerFor(product)
    const { id } = await owner.ok('POST', '/account/tickets', { kind: 'support', subject: 'Help', body: 'Broken', priority: 'normal' })
    const get = async () => await owner.ok('GET', `/account/tickets/${id}`)
    const pdf = { label: 'shot.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4 test').toString('base64') }
    expect(await owner.no('POST', `/account/tickets/${id}/files`, { ...pdf, mime: 'text/plain' })).toMatch(/PDF, PNG/)
    expect(await owner.no('POST', `/account/tickets/${id}/files`, { ...pdf, mime: 'image/png' })).toMatch(/PDF, Word/)
    const { id: file } = await owner.ok('POST', `/account/tickets/${id}/files`, pdf)
    expect((await get()).files).toMatchObject([{ label: 'shot.pdf' }])
    expect((await owner.req('GET', `/account/files/${file}`)).status).toBe(200)

    expect(await owner.no('POST', `/account/tickets/${id}/escalate`, {})).toMatch(/once the answer date/)
    await h.advance(10)
    await owner.ok('POST', `/account/tickets/${id}/escalate`, {})
    expect(await owner.no('POST', `/account/tickets/${id}/escalate`, {})).toMatch(/already/)
    await h.admin.ok('PUT', `/desk/tickets/${id}`, { investigating: true })
    expect((await get()).ticket).toMatchObject({ stage: 'investigating', priority: 'high' })
    await h.admin.ok('POST', `/desk/tickets/${id}/resolve`, { resolution: 'Fixed' })
    expect((await get()).ticket).toMatchObject({ stage: 'resolved', can_reopen: true })
    await owner.ok('POST', `/account/tickets/${id}/reopen`, { body: 'Still broken' })
    const again = await get()
    expect(again.ticket).toMatchObject({ stage: 'open', resolution: null })
    expect(again.messages.map((m: Json) => m.body)).toContain('Earlier answer: Fixed')
    await h.admin.ok('POST', `/desk/tickets/${id}/resolve`, { resolution: 'Fixed again' })
    await h.advance(8)
    expect(await owner.no('POST', `/account/tickets/${id}/reopen`, { body: 'x' })).toMatch(/for 7 days/)
    expect((await get()).ticket.stage).toBe('closed')
  })
})

describe('the organization account', () => {
  it('keeps contacts, blocks withdrawals on expired documents, takes a sheet of referrals and announces to the right partners', async () => {
    const { id: product } = await h.product({ product: { slug: 'org-account' } })
    const owner = await h.partnerFor(product)
    const add = (name: string) => owner.ok('POST', '/account/contacts', { purpose: 'legal', name, email: `${name}@contacts.example` })
    await add('lea')
    const [only] = (await owner.ok('GET', '/account/organization')).contacts
    expect(await owner.no('DELETE', `/account/contacts/${only.id}`)).toMatch(/at least one/)
    await add('max')
    await owner.ok('DELETE', `/account/contacts/${only.id}`)

    const day = (n: number) => new Date(h.now.getTime() + n * 86_400_000).toISOString().slice(0, 10)
    const pdf = { label: 'Trade licence', mime: 'application/pdf', data: Buffer.from('%PDF-1.4').toString('base64') }
    expect(await owner.no('POST', '/account/verification', { ...pdf, expiresOn: day(-1) })).toMatch(/already expired/)
    await owner.ok('POST', '/account/verification', { ...pdf, expiresOn: day(5) })
    await h.sweep()
    await h.advance(6)
    expect(await owner.no('POST', '/account/payout-requests', {})).toMatch(/has expired/)
    await owner.ok('POST', '/account/verification', { ...pdf, expiresOn: day(400) })
    expect(await owner.no('POST', '/account/payout-requests', {})).toMatch(/nothing ready/)

    const name = (await h.db.system((tx) => tx.row(`SELECT name FROM core.products WHERE id = $1`, [product])))!.name
    const head = 'product,company,country,website,contact name,contact email,phone,requirement,consent'
    const sheet = `${head}\n${name},Kilo,US,,Ana,ana@kilo.example,,Needs it,yes\n${name},Lima,US,,Bo,not-an-email,,Needs it,yes`
    expect((await owner.ok('POST', '/partner/leads/sheet', { sheet })).added).toBe(0)
    const sent = await owner.ok('POST', '/partner/leads/sheet', { sheet, submit: true })
    expect(sent).toMatchObject({ added: 1 })
    expect(sent.rows[1].errors.join()).toMatch(/contactEmail/)

    const today = h.now.toISOString().slice(0, 10)
    await h.admin.ok('POST', '/desk/announcements', { title: 'For companies', body: 'News', audience: 'organization', startsOn: today, endsOn: today })
    await h.admin.ok('POST', '/desk/announcements', { title: 'For people', body: 'News', audience: 'individual', startsOn: today, endsOn: today })
    expect((await owner.ok('GET', '/partner/home')).announcements.map((a: Json) => a.title)).toEqual(['For companies'])
    const file = await owner.req('GET', '/account/export-all')
    expect(file.status).toBe(200)
  })

  it('turns a personal account into a new organization and leaves the referrals behind', async () => {
    const solo = await h.org('partner', { accountType: 'individual' })
    await solo.ok('POST', '/account/conversion', { name: 'Solo and Co', country: 'BD' })
    const [asked] = (await h.admin.ok('GET', '/desk/approvals')).conversions
    await h.admin.ok('POST', `/desk/conversions/${asked.id}`, { approve: 'yes' })
    const { accounts } = await solo.ok('GET', '/auth/me')
    expect(accounts.map((a: Json) => a.accountType)).toEqual(['individual', 'organization'])
    expect(await solo.no('POST', '/account/conversion', { name: 'Again', country: 'BD' })).toMatch(/already belong/)
  })
})

describe('the platform team', () => {
  it('lets each specialist change only their own area', async () => {
    const staff = async (role: string) => {
      const email = `${role}@desk.test`
      await h.admin.ok('POST', '/desk/staff', { email, role })
      const { body } = (await h.db.system((tx) => tx.row(`SELECT body FROM core.outbox WHERE recipient = $1 ORDER BY created_at DESC LIMIT 1`, [email])))!
      await h.call('POST', `/auth/invites/${/\/join\/([\w-]+)/.exec(body)![1]}`, { name: role, password: PASSWORD })
      return h.login(email)
    }
    const today = h.now.toISOString().slice(0, 10)
    const news = { title: 'Note', body: 'Note', audience: 'all', startsOn: today, endsOn: today }
    const compliance = await staff('compliance'), products = await staff('product_manager'), suppliers = await staff('supplier_manager')
    const org = await h.org('partner')
    await compliance.ok('POST', `/desk/organizations/${org.id}/suspend`, { reason: 'Check' })
    await compliance.ok('GET', '/desk/approvals')
    expect(await compliance.no('POST', '/desk/payouts', {})).toMatch(/does not include/)
    expect(await compliance.no('POST', '/desk/announcements', news)).toMatch(/does not include/)
    expect(await products.no('POST', `/desk/organizations/${org.id}/approve`)).toMatch(/does not include/)
    const { id: product } = await h.product({ product: { slug: 'staffed' } })
    await products.ok('PUT', `/desk/products/${product}/featured`, { until: null })
    await suppliers.ok('POST', '/desk/suppliers', { name: 'New source', country: 'BD' })
    expect(await suppliers.no('PUT', `/desk/products/${product}/price`, {})).toMatch(/does not include/)
  })
})

describe('fraud checks', () => {
  it('logs codes that fail, lists accounts that share a payout account, and pauses payouts while a case is open', async () => {
    const one = await h.org('partner'), two = await h.org('partner')
    const bank = { method: 'bank', holder: 'Org', institution: 'Bank', country: 'US', accountNumber: '998877665544' }
    await one.ok('POST', '/account/payout-accounts', bank)
    await two.ok('POST', '/account/payout-accounts', bank)
    await h.call('GET', '/public/links/madeup12')
    let view = await h.admin.ok('GET', '/desk/fraud')
    expect(view.codes).toMatchObject([{ code: 'madeup12', reason: 'unknown', tries: 1 }])
    expect(view.related).toEqual([expect.objectContaining({ what: 'Same payout account' })])
    const { id } = await h.admin.ok('POST', '/desk/fraud/cases', { orgId: one.id, subject: 'Shared bank account' })
    expect(await h.admin.no('POST', '/desk/fraud/cases', { orgId: one.id, subject: 'Again' })).toMatch(/already/)
    expect(await one.no('POST', '/account/payout-requests', {})).toMatch(/paused/)
    await h.admin.ok('POST', `/desk/fraud/cases/${id}/close`, { outcome: 'cleared', reason: 'Two brothers, one bank account' })
    expect(await one.no('POST', '/account/payout-requests', {})).toMatch(/nothing ready/)
    view = await h.admin.ok('GET', '/desk/fraud')
    expect(view.cases[0]).toMatchObject({ outcome: 'cleared' })
  })

  it('keeps a customer with the partner whose link they used, once the same email is confirmed', async () => {
    const { id: productId } = await h.product({ product: { slug: 'two-devices' } })
    const partner = await h.partnerFor(productId)
    const { slug } = (await h.db.system((tx) => tx.row(`SELECT slug FROM core.products WHERE id = $1`, [productId])))!
    await partner.ok('POST', '/partner/links', { productId, campaign: 'Flyer' })
    const code = (await partner.ok('GET', '/partner/links')).links[0].code
    const asked = await h.call('POST', '/public/enquiries', { code, product: slug, companyName: 'Phone First', country: 'US', contactName: 'Pia', contactEmail: 'pia@first.example', message: 'Tell me more', consent: true })
    expect(asked.body).toMatchObject({ ref: expect.any(String) })
    await h.call('POST', '/auth/register', { kind: 'customer', orgName: 'Phone First', country: 'US', name: 'Pia', email: 'pia@first.example', password: PASSWORD })
    const referrer = () => h.db.system((tx) => tx.row(`SELECT referred_partner_id AS id FROM core.organizations WHERE name = 'Phone First'`))
    expect((await referrer())!.id).toBeNull()
    const { body } = (await h.db.system((tx) => tx.row(`SELECT body FROM core.outbox WHERE recipient = 'pia@first.example' AND body LIKE '%/verify/%' ORDER BY created_at DESC LIMIT 1`)))!
    const laptop = await h.login('pia@first.example')
    await laptop.ok('POST', `/auth/verify/${/\/verify\/([\w-]+)/.exec(body)![1]}`)
    expect((await referrer())!.id).toBe(partner.id)
  })
})

describe('team growth', () => {
  it('counts an incentive, moves a member with both sides agreeing, and reports a tracking outage', async () => {
    const from = await h.org('partner'), to = await h.org('partner')
    const email = 'mover@growth.test'
    await from.ok('POST', '/account/team/invites', { email, role: 'member' })
    const { body } = (await h.db.system((tx) => tx.row(`SELECT body FROM core.outbox WHERE recipient = $1 ORDER BY created_at DESC LIMIT 1`, [email])))!
    await h.call('POST', `/auth/invites/${/\/join\/([\w-]+)/.exec(body)![1]}`, { name: 'Mover', password: PASSWORD })
    const mover = await h.login(email), today = h.now.toISOString().slice(0, 10)

    await from.ok('POST', '/account/incentives', { name: 'Autumn push', metric: 'referrals', target: 3, reward: 'A day off', startsOn: today, endsOn: today })
    expect((await mover.ok('GET', '/account/incentives')).incentives[0].people).toEqual([expect.objectContaining({ name: 'Mover', done: 0 })])
    expect(await mover.no('POST', '/account/incentives', { name: 'x', metric: 'wins', target: 1, reward: 'x', startsOn: today, endsOn: today })).toMatch(/owner or admin/)

    const { code } = (await h.db.system((tx) => tx.row(`SELECT code FROM core.referral_codes WHERE org_id = $1 AND user_id IS NULL`, [to.id])))!
    await mover.ok('POST', '/account/transfers', { code, reason: 'I moved city' })
    const [asked] = (await to.ok('GET', '/account/transfers')).arriving
    expect((await h.admin.ok('GET', '/desk/transfers')).transfers).toEqual([])
    await to.ok('POST', `/account/transfers/${asked.id}`, { accept: true })
    await h.admin.ok('POST', `/desk/transfers/${asked.id}`, { approve: true })
    const again = await h.login(email)
    expect((await again.ok('GET', '/auth/me')).accounts.map((a: Json) => a.id ?? a.orgId)).toEqual([to.id])

    await h.admin.ok('POST', '/desk/incidents', { message: 'Link visits were not counted', startedOn: today })
    const [incident] = (await from.ok('GET', '/partner/home')).incidents
    expect(incident).toMatchObject({ message: 'Link visits were not counted', resolved_at: null })
    await h.admin.ok('POST', `/desk/incidents/${incident.id}/resolve`)
    expect((await from.ok('GET', '/partner/home')).incidents[0].resolved_at).not.toBeNull()
  })
})
