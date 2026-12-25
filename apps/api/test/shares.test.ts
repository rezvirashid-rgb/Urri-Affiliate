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
    expect((await seller.ok('GET', '/partner/shares')).totals).toMatchObject([{ amount_minor: '1667' }])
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
