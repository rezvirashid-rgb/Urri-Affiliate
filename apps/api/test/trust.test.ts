import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Harness, type Json, PASSWORD } from './harness.ts'

const h = new Harness()
beforeAll(() => h.start('partner_platform_test_trust'))
afterEach(() => h.checkBooks())
afterAll(() => h.stop())

const emailOf = async (orgId: string) => (await h.db.system((tx) => tx.row(`SELECT u.email FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = $1`, [orgId])))!.email as string
const earnings = async (partner: { ok: (m: string, p: string) => Promise<Json> }) => (await partner.ok('GET', '/partner/earnings')).items as Json[]
/** A referral won and paid. */
async function paid() {
  const { id: product } = await h.product(), partner = await h.partnerFor(product)
  const deal = await h.deal(partner, product), order = await h.win(deal)
  await h.pay(order.customerToken)
  return { product, partner, deal, ...order }
}

describe('keeping the programme honest', () => {
  it('US-161 a referral of oneself is flagged', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product)
    await partner.ok('POST', '/partner/leads', h.lead(product, { contactEmail: await emailOf(partner.id) }))
    const [lead] = (await h.admin.ok('GET', '/desk/fraud')).leads
    expect(lead.risks.join()).toMatch(/partner themselves/)
  })

  it('US-162 a suspicious pattern is flagged', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product)
    await partner.ok('POST', '/partner/leads', h.lead(product, { contactPhone: '+1 555 222 3333' }))
    const second = await partner.ok('POST', '/partner/leads', h.lead(product, { contactPhone: '+1 555 222 3333' }))
    const flagged = (await h.admin.ok('GET', '/desk/fraud')).leads.find((l: Json) => l.id === second.id)
    expect(flagged.risks.join()).toMatch(/Same phone number/)
  })

  it('US-163 one payment earns one commission, however often it is sent', async () => {
    const { partner, deal, customerToken } = await paid()
    const before = await earnings(partner)
    const { invoices } = (await h.call('GET', `/pay/${customerToken}`)).body
    for (const i of invoices) await h.call('POST', `/pay/${customerToken}/invoices/${i.id}`)
    expect(await h.admin.no('POST', `/desk/deals/${deal}/win`, { quantity: 1, taxBps: 0 })).toBeTruthy()
    expect(await earnings(partner)).toEqual(before)
  })

  it('US-164 many visits with nobody asking are flagged', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product)
    await partner.ok('POST', '/partner/links', { productId: product, campaign: 'Robots' })
    const { code } = (await partner.ok('GET', '/partner/links')).links[0]
    await h.call('GET', `/public/links/${code}`)
    await h.db.system((tx) => tx.rows(`UPDATE core.link_visits SET visits = 500 WHERE link_id = (SELECT id FROM core.referral_links WHERE code = $1)`, [code]))
    expect((await h.admin.ok('GET', '/desk/fraud')).links.map((l: Json) => l.code)).toContain(code)
  })

  it('US-165 invented codes are logged and the record of who brought a customer cannot be rewritten', async () => {
    await h.call('GET', '/public/links/forged99')
    expect((await h.admin.ok('GET', '/desk/fraud')).codes).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'forged99', reason: 'unknown' })]))
    await paid()
    await expect(h.db.system((tx) => tx.rows(`UPDATE core.attributions SET team_name = 'x'`))).rejects.toThrow(/permission denied/)
  })

  it('US-166 a case stops payouts, and confirmed abuse takes paid commission back', async () => {
    const { partner, orderId } = await paid()
    await h.admin.ok('POST', `/desk/orders/${orderId}/delivered`, {})
    await partner.ok('POST', '/account/payout-accounts', { method: 'bank', holder: 'Org', institution: 'Bank', country: 'US', accountNumber: '55667788' })
    const [account] = await h.db.system((tx) => tx.rows(`SELECT id FROM core.payout_accounts WHERE org_id = $1`, [partner.id]))
    await h.admin.ok('POST', `/desk/payout-accounts/${account!.id}/decision`, { status: 'verified' })
    h.advance(31)
    await h.payout()
    const { id } = await h.admin.ok('POST', '/desk/fraud/cases', { orgId: partner.id, subject: 'Made-up customer' })
    expect(await partner.no('POST', '/account/payout-requests', {})).toMatch(/paused/)
    await h.admin.ok('POST', `/desk/fraud/cases/${id}/close`, { outcome: 'confirmed', reason: 'The customer does not exist' })
    const [taken] = (await h.admin.ok('GET', '/desk/fraud')).recoverable.filter((r: Json) => r.org_id === partner.id)
    await h.admin.ok('POST', `/desk/fraud/cases/${id}/recover`, { payableId: taken.id, reason: 'Made-up customer' })
    expect((await earnings(partner)).some((e) => e.amount_minor.startsWith('-') && /after a check/.test(e.explanation))).toBe(true)
  })

  it('US-167 accounts that share a payout account are listed together', async () => {
    const one = await h.org('partner'), two = await h.org('partner')
    for (const p of [one, two]) await p.ok('POST', '/account/payout-accounts', { method: 'bank', holder: 'Org', institution: 'Bank', country: 'US', accountNumber: '121212343434' })
    expect((await h.admin.ok('GET', '/desk/fraud')).related).toEqual(expect.arrayContaining([expect.objectContaining({ what: 'Same payout account' })]))
  })

  it('US-168 and US-169 a refund after payment takes the commission back and shows a balance below zero', async () => {
    const { partner, deal, orderId } = await paid()
    await h.admin.ok('POST', `/desk/orders/${orderId}/delivered`, {})
    h.advance(31)
    await h.payout()
    const invoice = (await h.admin.ok('GET', `/desk/deals/${deal}`)).invoices.find((i: Json) => i.status === 'paid')
    await h.admin.ok('POST', `/desk/invoices/${invoice.id}/refund`, { amount: '1000', reason: 'Customer request' })
    expect((await partner.ok('GET', '/partner/earnings')).totals[0].payable).toBe('-10000')
  })

  it('US-177 and US-178 a move to another organization leaves earlier referrals with the one that owned them', async () => {
    const { id: product } = await h.product()
    const from = await h.partnerFor(product), to = await h.partnerFor(product), email = 'mover@trust.test'
    await from.ok('POST', '/account/team/invites', { email, role: 'member' })
    const { body } = (await h.db.system((tx) => tx.row(`SELECT body FROM core.outbox WHERE recipient = $1 ORDER BY created_at DESC LIMIT 1`, [email])))!
    await h.call('POST', `/auth/invites/${/\/join\/([\w-]+)/.exec(body)![1]}`, { name: 'Mover', password: PASSWORD })
    const mover = await h.login(email)
    const lead = await mover.ok('POST', '/partner/leads', h.lead(product))
    const { code } = (await h.db.system((tx) => tx.row(`SELECT code FROM core.referral_codes WHERE org_id = $1 AND user_id IS NULL`, [to.id])))!
    await mover.ok('POST', '/account/transfers', { code, reason: 'Moved city' })
    const [asked] = (await to.ok('GET', '/account/transfers')).arriving
    await to.ok('POST', `/account/transfers/${asked.id}`, { accept: true })
    await h.admin.ok('POST', `/desk/transfers/${asked.id}`, { approve: true })
    const ids = async (p: { ok: (m: string, path: string) => Promise<Json> }) => (await p.ok('GET', '/partner/leads')).map((l: Json) => l.id)
    expect(await ids(from)).toContain(lead.id)
    expect(await ids(to)).not.toContain(lead.id)
    expect(await ids(await h.login(email))).not.toContain(lead.id)
  })

  it('US-193 nothing is earned until money arrives', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product)
    const order = await h.win(await h.deal(partner, product))
    expect(await earnings(partner)).toEqual([])
    await h.pay(order.customerToken)
    expect((await earnings(partner)).map((e) => e.amount_minor)).toEqual(['10000'])
  })

  it('US-192 half the money back takes half the commission back', async () => {
    const { partner, deal } = await paid()
    const invoice = (await h.admin.ok('GET', `/desk/deals/${deal}`)).invoices.find((i: Json) => i.status === 'paid')
    await h.admin.ok('POST', `/desk/invoices/${invoice.id}/refund`, { amount: '500', reason: 'Half returned' })
    expect((await earnings(partner)).map((e) => e.amount_minor).sort()).toEqual(['-5000', '10000'])
  })
})
