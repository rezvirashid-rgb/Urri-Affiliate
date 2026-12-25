import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { portalLink } from '../src/customers/links.ts'
import { Client, Harness, HIDDEN, type Json, PASSWORD } from './harness.ts'

const h = new Harness(), all = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, from: '09:00', to: '17:00' }))
let product: string, partner: Client & { id: string }, deal: string, won: { orderId: string; customerToken: string }, customer: string
const buyer = { companyName: 'Corner Shops', website: 'https://corner.example', contactName: 'Ana Buyer', contactEmail: 'ana@corner.example' }
beforeAll(async () => {
  await h.start('partner_platform_test_accounts')
  product = (await h.product()).id
  partner = await h.partnerFor(product)
  deal = await h.deal(partner, product, buyer); won = await h.win(deal)
  await h.pay(won.customerToken)
  customer = (await h.admin.ok('GET', '/desk/customers')).customers.find((c: Json) => c.name === 'Corner Shops').id
})
afterEach(() => h.checkBooks())
afterAll(() => h.stop())
const page = () => h.admin.ok('GET', `/desk/customers/${customer}`)
const mails = (to: string) => h.db.system((tx) => tx.rows(`SELECT subject, body FROM core.outbox WHERE recipient = $1 ORDER BY created_at DESC, id`, [to]))

describe('one page per customer', () => {
  it('shows the desk everything, with the same money as the sales report', async () => {
    const p = await page(), report = await h.admin.ok('GET', `/desk/sales?customer=${customer}`)
    expect(p).toMatchObject({ customer: { name: 'Corner Shops' }, health: { health: 'good' }, payments: 1, people: [{ email: 'ana@corner.example' }] })
    expect(p.totals).toEqual(report.totals)
    expect(p.orders[0]).toMatchObject({ status: 'active', supplier_name: HIDDEN.name })
    expect(BigInt(p.orders[0].supplier_minor)).toBeGreaterThan(0n)
    expect((await h.admin.req('GET', '/desk/customers/00000000-0000-4000-8000-000000000000')).status).toBe(404)
  })

  it('shows a partner their own customers, without cost, profit or other partners', async () => {
    const other = await h.partnerFor(product)
    // The same company buys a second time, through someone else.
    const second = await h.product({ product: { slug: 'second-one' } })
    await h.join(other, second.id)
    await h.win(await h.deal(other, second.id, buyer))
    const mine = await partner.ok('GET', `/partner/customers/${customer}`), text = JSON.stringify(mine)
    expect(mine.orders).toHaveLength(1)
    expect(mine.invoices).toHaveLength(1)
    expect(BigInt(mine.earned[0].amount)).toBeGreaterThan(0n)
    expect(text).not.toMatch(/orbit|supplier|margin|profit|cost/i)
    expect((await other.ok('GET', `/partner/customers/${customer}`)).orders).toHaveLength(1)
    expect((await page()).orders).toHaveLength(2)
    const stranger = await h.partnerFor(product)
    expect(await stranger.ok('GET', '/partner/customers')).toEqual([])
    expect((await stranger.req('GET', `/partner/customers/${customer}`)).status).toBe(404)
    expect((await partner.req('GET', `/desk/customers/${customer}`)).status).toBe(403)
  })

  it('lists people who registered and did not buy yet', async () => {
    await h.call('POST', '/auth/register', { kind: 'customer', orgName: 'Just Looking', country: 'US', name: 'Lee', email: 'lee@looking.example', password: PASSWORD })
    expect((await h.admin.ok('GET', '/desk/customers')).registered).toEqual([expect.objectContaining({ name: 'Just Looking', confirmed: false, contact_email: 'lee@looking.example' })])
  })
})

describe('looking after customers', () => {
  it('invites a customer on the planned day, once, and books with their own account manager', async () => {
    const { team } = await page(), manager = team[0].id
    expect(await h.admin.no('PUT', `/desk/customers/${customer}/plan`, { managerId: partner.id })).toMatch(/not found/i)
    expect(await h.admin.no('PUT', `/desk/customers/${customer}/plan`, { checkInDays: 90, nextCheckIn: '2020-01-01' })).toMatch(/past/)
    await h.admin.ok('PUT', `/desk/customers/${customer}/plan`, { managerId: manager, checkInDays: 90 })
    expect((await page()).customer).toMatchObject({ manager_id: manager, check_in_days: 90 })
    expect((await partner.ok('GET', `/partner/customers/${customer}`)).customer.manager).toBe(team[0].name)

    await h.sweep()
    const invitations = async () => (await mails(buyer.contactEmail)).filter((m) => m.subject === 'How is it going?')
    expect(await invitations()).toEqual([])
    h.advance(91); await h.sweep(); await h.sweep()
    const [mail, ...more] = await invitations()
    expect(more).toEqual([])
    const task = async () => (await h.admin.ok('GET', '/desk/home')).tasks.filter((t: Json) => t.kind === 'check_in')
    expect(await task()).toEqual([expect.objectContaining({ assignee_id: manager, title: 'Check in with Corner Shops' })])

    // The link in the email opens the customer's page, where they pick a time.
    const token = /\/c\/([\w-]+)#demos/.exec(mail!.body)![1]
    await h.admin.ok('PUT', '/desk/calendar', { timeZone: 'UTC', kinds: ['review'], meetingLink: 'https://meet.example/room', noticeHours: 1, bufferMinutes: 0, hours: all })
    const [review] = (await h.call('GET', '/public/times')).body, home = (await h.call('GET', `/portal/${token}`)).body
    expect(home.managers).toEqual([{ name: team[0].name }])
    expect((await h.call('POST', `/portal/${token}/deals/${home.deals[0].id}/bookings`, { kind: 'review', startsAt: review.times[0], timeZone: 'UTC' })).status).toBe(201)
    expect(await task()).toEqual([])
    expect((await page()).meetings[0]).toMatchObject({ kind: 'review', presenter: team[0].name })
    // Ending the plan ends the invitations.
    await h.admin.ok('PUT', `/desk/customers/${customer}/plan`, { managerId: manager })
    h.advance(200); await h.sweep()
    expect(await invitations()).toHaveLength(1)
  })

  it('puts a wish to cancel first, with the account manager, and marks the customer at risk', async () => {
    const link = await h.db.system((tx) => portalLink(tx, customer, partner.id, h.now)), token = link.split('/c/')[1], at = `/portal/${token}/tickets`
    expect((await h.call('POST', at, { kind: 'cancel', subject: 'Stop', body: 'We close a shop' })).status).toBe(422)
    const { body } = await h.call('POST', at, { kind: 'cancel', subject: 'Stop', body: 'We close a shop', orderId: won.orderId })
    const p = await page()
    expect(p.health).toMatchObject({ health: 'at_risk', reasons: expect.arrayContaining(['Asked to cancel']) })
    expect(p.tickets[0]).toMatchObject({ id: body.id, kind: 'cancel' })
    expect((await h.admin.ok('GET', `/desk/tickets/${body.id}`)).ticket).toMatchObject({ priority: 'high', assignee_id: p.customer.manager_id })
    // Asking changes nothing by itself. The desk decides.
    expect(p.orders.find((o: Json) => o.id === won.orderId).status).toBe('active')
    const mine = (await partner.ok('GET', '/partner/customers')).find((c: Json) => c.id === customer)
    expect(mine).toMatchObject({ health: 'at_risk' })
    expect((await h.call('POST', at, { kind: 'change', subject: 'More seats', body: '20 instead of 10', orderId: won.orderId })).status).toBe(201)
  })
})
