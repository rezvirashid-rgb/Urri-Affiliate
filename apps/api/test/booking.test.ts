import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, Harness, type Json, PASSWORD } from './harness.ts'

const h = new Harness()
const every = (from: string, to: string) => [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, from, to }))
const hours = (over: Json = {}) => ({ timeZone: 'UTC', kinds: ['demo', 'call', 'setup', 'review'], meetingLink: 'https://meet.example/room', noticeHours: 1, bufferMinutes: 0, hours: every('09:00', '12:00'), ...over })
let product: string, slug: string
beforeAll(async () => {
  await h.start('partner_platform_test_booking')
  product = (await h.product()).id
  slug = (await h.db.system((tx) => tx.row(`SELECT slug FROM core.products WHERE id = $1`, [product])))!.slug
})
afterAll(() => h.stop())

const times = async (kind = 'demo'): Promise<string[]> => (await h.call('GET', '/public/times')).body.find((k: Json) => k.kind === kind)?.times ?? []
const visitor = (startsAt: string, email: string, over: Json = {}) => h.call('POST', '/public/bookings', { kind: 'demo', startsAt, timeZone: 'Asia/Dhaka', product: slug, companyName: 'Corner', country: 'US', contactName: 'Ana', contactEmail: email, consent: true, ...over })
const mails = (to: string) => h.db.system((tx) => tx.rows(`SELECT * FROM core.outbox WHERE recipient = $1 ORDER BY created_at DESC, id`, [to]))
const listed = async (ref: string) => (await h.admin.ok('GET', '/desk/demos')).find((d: Json) => d.ref === ref)

describe('booking', () => {
  it('offers nothing until someone in the team sets hours, and refuses hours that make no sense', async () => {
    expect((await h.call('GET', '/public/times')).body).toEqual([])
    expect(await h.admin.no('PUT', '/desk/calendar', hours({ timeZone: 'Mars/Base' }))).toMatch(/time zone/)
    expect(await h.admin.no('PUT', '/desk/calendar', hours({ hours: [{ weekday: 1, from: '12:00', to: '09:00' }] }))).toMatch(/start before/)
    expect(await h.admin.no('PUT', '/desk/calendar', hours({ hours: [{ weekday: 1, from: '09:00', to: '12:00' }, { weekday: 1, from: '11:00', to: '13:00' }] }))).toMatch(/overlap/)
    expect(await h.admin.no('PUT', '/desk/calendar', hours({ meetingLink: 'https://meet.example/orbit-systems' }))).toMatch(/reveal/)
    await h.admin.ok('PUT', '/desk/calendar', hours())
    expect((await times()).length).toBeGreaterThan(50)
    // The public list says when, never who.
    expect(JSON.stringify((await h.call('GET', '/public/times')).body)).not.toMatch(/user|name":"(?!Demo|Call|Setup|Review)/i)
  })

  it('a visitor books, gets a calendar file, moves and cancels with the link from the email', async () => {
    const [first] = await times(), later = (await times()).at(-1)!
    const { body: { ref } } = await visitor(first!, 'ana@corner.test', { note: 'Two shops' })
    expect(await times()).not.toContain(first)
    expect((await visitor(first!, 'bo@corner.test')).body.message).toMatch(/no longer free/)
    // The refused booking leaves nothing behind.
    expect(await mails('bo@corner.test')).toEqual([])
    const [mail] = await mails('ana@corner.test')
    expect(mail!.body).toMatch(/\(Asia\/Dhaka\), 45 minutes[\s\S]+https:\/\/meet\.example\/room/)
    expect(mail!.calendar).toMatch(/METHOD:PUBLISH[\s\S]+SEQUENCE:0/)
    const key = /\/meet\/([0-9a-f]{64})/.exec(mail!.body)![1]
    expect(await listed(ref)).toMatchObject({ status: 'confirmed', customer_name: 'Corner', product_name: expect.any(String), focus: 'Two shops' })

    expect((await h.call('POST', `/public/meetings/${key}/move`, { startsAt: '2026-01-01T03:17:00Z', timeZone: 'UTC' })).body.message).toMatch(/no longer free/)
    expect((await h.call('POST', `/public/meetings/${key}/move`, { startsAt: later, timeZone: 'UTC' })).status).toBe(204)
    expect((await h.call('GET', `/public/meetings/${key}`)).body).toMatchObject({ starts_at: later, status: 'confirmed' })
    expect(await times()).toContain(first)
    expect((await mails('ana@corner.test')).map((m) => /SEQUENCE:\d/.exec(m.calendar)![0]).sort()).toEqual(['SEQUENCE:0', 'SEQUENCE:1'])
    expect((await h.call('POST', `/public/meetings/${key}/cancel`)).status).toBe(204)
    expect(await times()).toContain(later)
    expect((await mails('ana@corner.test')).some((m) => /METHOD:CANCEL[\s\S]+SEQUENCE:2/.test(m.calendar))).toBe(true)
    expect((await h.call('POST', `/public/meetings/${key}/cancel`)).body.message).toMatch(/no longer be changed/)
    expect((await h.call('GET', `/public/meetings/${'0'.repeat(64)}`)).status).toBe(404)
  })

  it('two people cannot book the same time, not even in the same instant', async () => {
    const at = (await times())[3]!
    const all = await Promise.all([1, 2, 3, 4, 5].map((i) => visitor(at, `race${i}@x.test`)))
    expect(all.filter((r) => r.status < 300)).toHaveLength(1)
    // The database refuses it as well, whatever the code does.
    const { ref } = all.find((r) => r.status < 300)!.body
    await expect(h.db.system((tx) => tx.rows(`INSERT INTO core.demos (kind, contact_email, presenter_id, mode, attendees, focus, status, starts_at, minutes) SELECT 'call', 'x@x.test', presenter_id, 'online', '', '', 'scheduled', starts_at + interval '10 minutes', 30 FROM core.demos WHERE ref = $1`, [ref]))).rejects.toThrow(/one_meeting_at_a_time/)
  })

  it('time off closes the calendar, and only a person themselves can end it', async () => {
    const at = (await times())[0]!, day = at.slice(0, 10)
    expect(await h.admin.ok('POST', '/desk/calendar/off', { from: day, to: day })).toHaveProperty('booked')
    expect((await times()).some((t) => t.startsWith(day))).toBe(false)
    const { off } = await h.admin.ok('GET', '/desk/calendar')
    await h.admin.ok('DELETE', `/desk/calendar/off/${off[0].id}`)
    expect((await times()).some((t) => t.startsWith(day))).toBe(true)
  })

  it('a booking through a partner link belongs to that partner and moves into the deal', async () => {
    const partner = await h.partnerFor(product), other = await h.partnerFor(product), { code } = await partner.ok('POST', '/partner/links', { productId: product, campaign: 'Fair' })
    const { body: { ref } } = await visitor((await times())[0]!, 'cy@corner.test', { code, companyName: 'Cy Shop' })
    const mine = async (who: Client) => (await who.ok('GET', '/partner/meetings')).meetings.find((m: Json) => m.ref === ref)
    const m = await mine(partner)
    expect(m).toMatchObject({ customer_name: 'Cy Shop', opportunity_id: null, presenter: 'Product Specialist' })
    expect(await mine(other)).toBeUndefined()
    expect((await other.req('POST', `/work/demos/${m.id}/move`, { startsAt: (await times())[5], timeZone: 'UTC' })).status).toBe(404)
    expect((await other.req('POST', `/work/demos/${m.id}/close`, { status: 'cancelled', reason: 'x' })).status).toBe(404)
    const { id } = await partner.ok('POST', '/partner/leads', { ...h.lead(product), companyName: 'Cy Shop', contactEmail: 'cy@corner.test', prospectId: m.prospect_id })
    const { dealId } = await h.admin.ok('POST', `/desk/leads/${id}/decision`, { decision: 'accepted' })
    expect((await partner.ok('GET', `/partner/deals/${dealId}`)).demos.map((d: Json) => d.ref)).toEqual([ref])
    // The result of a demo moves the deal on, as before.
    h.advance(22)
    await h.admin.ok('POST', `/work/demos/${m.id}/complete`, { attended: 'Cy', outcome: 'Wants a quote' })
    expect((await partner.ok('GET', `/partner/deals/${dealId}`)).deal.stage_type).toBe('demo')
  })

  it('customers and partners book from a deal, a review does not move the deal, and strangers see nothing', async () => {
    const partner = await h.partnerFor(product), deal = await h.deal(partner, product), email = (await h.admin.ok('GET', `/desk/deals/${deal}`)).deal.contact_email
    const c = new Client(h, (await h.call('POST', '/auth/register', { kind: 'customer', orgName: 'Any', country: 'US', name: 'Dana', email, password: PASSWORD })).body.token)
    const verify = (await mails(email)).find((m) => m.body.includes('/verify/'))!.body
    await c.ok('POST', `/auth/verify/${/\/verify\/([\w-]+)/.exec(verify)![1]}`)
    const free = await times('review')
    const { id } = await c.ok('POST', `/portal/me/deals/${deal}/bookings`, { kind: 'review', startsAt: free[0], timeZone: 'America/New_York' })
    await partner.ok('POST', `/work/deals/${deal}/bookings`, { kind: 'setup', startsAt: (await times('setup')).at(-1), timeZone: 'UTC' })
    expect((await c.ok('GET', '/portal/me')).demos.map((d: Json) => d.kind).sort()).toEqual(['review', 'setup'])
    await c.ok('POST', `/portal/me/demos/${id}/move`, { startsAt: free[8], timeZone: 'America/New_York' })

    const stranger = new Client(h, (await h.call('POST', '/auth/register', { kind: 'customer', orgName: 'S', country: 'US', name: 'S', email: 'stranger@x.test', password: PASSWORD })).body.token)
    expect((await stranger.req('POST', `/portal/me/demos/${id}/cancel`)).status).toBe(404)
    expect((await stranger.req('POST', `/portal/me/deals/${deal}/bookings`, { kind: 'review', startsAt: free[9], timeZone: 'UTC' })).status).toBe(404)
    const before = (await partner.ok('GET', `/partner/deals/${deal}`)).deal.stage_key
    h.advance(22)
    await h.admin.ok('POST', `/work/demos/${id}/complete`, { attended: 'Dana', outcome: 'All fine' })
    expect((await partner.ok('GET', `/partner/deals/${deal}`)).deal.stage_key).toBe(before)
  })

  it('without a meeting link the desk is asked for one, and a day before everyone is reminded once', async () => {
    await h.admin.ok('PUT', '/desk/calendar', hours({ meetingLink: undefined }))
    const all = await times(), at = all.find((t) => new Date(t).getTime() > h.now.getTime() + 3 * 86_400_000)!
    const { body: { ref } } = await visitor(at, 'di@corner.test')
    const d = await listed(ref)
    expect(d.status).toBe('scheduled')
    expect((await h.admin.ok('GET', '/desk/home')).tasks.some((t: Json) => t.title.includes(ref))).toBe(true)
    await h.admin.ok('POST', `/work/demos/${d.id}/schedule`, { startsAt: at, minutes: 45, meetingLink: 'https://meet.example/one' })
    await h.admin.ok('POST', `/work/demos/${d.id}/confirm`)
    const reminders = async () => (await mails('di@corner.test')).filter((m) => m.body.includes('is tomorrow')).length
    await h.sweep()
    expect(await reminders()).toBe(0)
    h.advance((new Date(at).getTime() - h.now.getTime()) / 86_400_000 - 0.5)
    await h.sweep(); await h.sweep()
    expect(await reminders()).toBe(1)
  })

  it('a time that the desk sets itself is no longer free either', async () => {
    await h.admin.ok('PUT', '/desk/calendar', hours())
    const partner = await h.partnerFor(product), deal = await h.deal(partner, product), at = (await times())[2]!
    const { id } = await partner.ok('POST', `/work/deals/${deal}/demos`, { mode: 'online', attendees: 'Owner', focus: 'Stock', preferredTimes: 'Mornings' })
    await h.admin.ok('POST', `/work/demos/${id}/schedule`, { startsAt: at, minutes: 45, meetingLink: 'https://meet.example/two' })
    expect(await times()).not.toContain(at)
    const { id: second } = await partner.ok('POST', `/work/deals/${deal}/demos`, { mode: 'online', attendees: 'Owner', focus: 'Stock', preferredTimes: 'Mornings' })
    expect(await h.admin.no('POST', `/work/demos/${second}/schedule`, { startsAt: at, minutes: 45 })).toMatch(/already has DM-/)
  })

  it('hides a note that names the supplier from the partner, and keeps one contact to three meetings', async () => {
    await h.admin.ok('PUT', '/desk/calendar', hours())
    const partner = await h.partnerFor(product), { code } = await partner.ok('POST', '/partner/links', { productId: product, campaign: 'X' })
    const { body: { ref } } = await visitor((await times())[0]!, 'ed@corner.test', { code, note: 'Is this Orbit Systems?' })
    expect(JSON.stringify(await partner.ok('GET', '/partner/meetings'))).not.toContain('Orbit')
    expect((await h.admin.ok('GET', '/desk/home')).tasks.some((t: Json) => t.title.startsWith(ref) && t.title.includes('Orbit Systems'))).toBe(true)
    for (const i of [1, 2]) expect((await visitor((await times())[i]!, 'ed@corner.test')).status).toBe(201)
    expect((await visitor((await times())[0]!, 'ed@corner.test')).body.message).toMatch(/three meetings/)
    expect((await visitor((await times('call'))[0]!, 'fi@corner.test', { kind: 'call' })).body.message).toMatch(/phone number/)
    expect((await partner.ok('POST', '/partner/meetings', { kind: 'call', phone: '+1 555 010 1234', startsAt: (await times('call'))[0], timeZone: 'UTC' })).ref).toMatch(/^DM-/)
  })
})
