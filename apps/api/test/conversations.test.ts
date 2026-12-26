import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SignedMail } from '../src/conversations/mail.ts'
import { portalLink } from '../src/customers/links.ts'
import { Client, Harness, type Json, PASSWORD } from './harness.ts'

const h = new Harness()
beforeAll(async () => { process.env.INBOUND_ADDRESS = 'hello@platform.test'; await h.start('partner_platform_test_conversations') })
afterAll(async () => { delete process.env.INBOUND_ADDRESS; await h.stop() })

let n = 0
const sign = (mail: Json, at = String(Math.floor(Date.now() / 1000))) => { const body = JSON.stringify(mail); return { 'x-timestamp': at, 'x-signature': h.app.get(SignedMail).sign(body, at) } }
const arrive = async (over: Json) => { const mail = { id: `m${++n}`, to: ['hello@platform.test'], subject: 'Hello', text: 'Hi there', dmarc: 'pass', ...over }; return h.call('POST', '/webhooks/email', mail, undefined, sign(mail)) }
const outbox = async (to: string) => h.db.system((tx) => tx.rows(`SELECT * FROM core.outbox WHERE recipient = $1 ORDER BY created_at DESC, id`, [to]))
const slugOf = async (id: string) => (await h.db.system((tx) => tx.row(`SELECT slug FROM core.products WHERE id = $1`, [id])))!.slug as string
const contact = async (deal: string) => (await h.admin.ok('GET', `/desk/deals/${deal}`)).deal.contact_email as string
/** The private page behind the link in the quote or order email. */
const token = async (deal: string) => { await h.win(deal); return (await h.db.system(async (tx) => { const d = (await tx.row(`SELECT customer_id, partner_org_id FROM core.opportunities WHERE id = $1`, [deal]))!; return portalLink(tx, d.customer_id, d.partner_org_id, h.now) })).split('/').pop()! }
const account = async (email: string) => {
  const c = new Client(h, (await h.call('POST', '/auth/register', { kind: 'customer', orgName: 'Any', country: 'US', name: 'Dana Buyer', email, password: PASSWORD })).body.token)
  const link = /\/verify\/([\w-]+)/.exec((await outbox(email)).find((m) => m.body.includes('/verify/'))!.body)![1]
  await c.ok('POST', `/auth/verify/${link}`)
  return c
}

describe('conversations', () => {
  it('let customer, partner and desk write to each other, and keep internal messages internal', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product), deal = await h.deal(partner, product), other = await h.partnerFor(product)
    const email = await contact(deal), c = await account(email)
    await partner.ok('POST', `/partner/deals/${deal}/messages`, { body: 'Internal: the customer seems slow to pay.' })
    await h.admin.ok('POST', `/desk/deals/${deal}/messages`, { body: 'Internal: noted, thanks.' })
    const { id } = await partner.ok('POST', `/partner/deals/${deal}/messages`, { to: 'customer', body: 'Hello, when can we talk?' })
    await h.admin.ok('POST', `/desk/deals/${deal}/messages`, { to: 'customer', body: 'We can also join.' })
    await c.ok('POST', `/portal/me/messages/${id}`, { body: 'Tomorrow at ten. Call +1 555 010 7777.' })

    const mine = await c.ok('GET', `/portal/me/messages/${id}`)
    expect(mine.messages.map((m: Json) => [m.mine, m.body])).toEqual([[false, 'Hello, when can we talk?'], [false, 'We can also join.'], [true, 'Tomorrow at ten. Call +1 555 010 7777.']])
    expect(mine.messages[1].sender).toBe('Platform')
    const home = await c.ok('GET', '/portal/me')
    expect(home.conversations).toHaveLength(1)
    expect(JSON.stringify([mine, home])).not.toMatch(/Internal/)
    const seen = await partner.ok('GET', `/partner/deals/${deal}`)
    expect(seen.messages.filter((m: Json) => m.kind === 'team')).toHaveLength(2)
    expect(seen.messages.filter((m: Json) => m.kind === 'customer')).toHaveLength(3)
    expect((await h.admin.ok('GET', `/desk/deals/${deal}`)).messages).toHaveLength(5)

    // Nobody else gets in, neither by reading nor by writing.
    const team = (await partner.ok('GET', '/partner/messages')).find((x: Json) => x.kind === 'team').id
    const stranger = await account(`stranger${n}@else.test`)
    for (const [who, path] of [[other, '/partner/messages/'], [stranger, '/portal/me/messages/'], [c, '/portal/me/messages/']] as const) {
      const target = who === c ? team : id
      expect((await who.req('GET', path + target)).status).toBe(404)
      expect((await who.req('POST', path + target, { body: 'x' })).status).toBe(404)
    }
    expect((await other.req('POST', `/partner/deals/${deal}/messages`, { to: 'customer', body: 'x' })).status).toBe(404)
  })

  it('tell the others by email with the whole text, and remember what is unread', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product), deal = await h.deal(partner, product), email = await contact(deal)
    const { id } = await partner.ok('POST', `/partner/deals/${deal}/messages`, { to: 'customer', body: 'Are 20 seats right?' })
    const [mail] = await outbox(email)
    expect(mail!.body).toMatch(/^--- Write your answer above[\s\S]+Are 20 seats right\?[\s\S]+answer this email/)
    expect(mail!.reply_to).toMatch(/^hello\+[0-9a-f]{32}@platform\.test$/)
    const link = await token(deal)
    h.advance(0.001)
    await h.call('POST', `/portal/${link}/messages`, { body: 'Yes, 20.' })
    const row = () => partner.ok('GET', '/partner/messages').then((l: Json[]) => l.find((x) => x.id === id)!)
    expect(await row()).toMatchObject({ unread: true, body: 'Yes, 20.' })
    await partner.ok('GET', `/partner/messages/${id}`)
    expect((await row()).unread).toBe(false)
  })

  it('hold a text that names the hidden supplier until the desk decides', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product), deal = await h.deal(partner, product), email = await contact(deal), c = await account(email)
    const { id, status } = await partner.ok('POST', `/partner/deals/${deal}/messages`, { to: 'customer', body: 'It is made by Orbit Systems.' })
    expect(status).toBe('held')
    expect((await c.ok('GET', `/portal/me/messages/${id}`)).messages).toEqual([])
    expect((await outbox(email)).filter((m) => m.body.includes('Orbit'))).toEqual([])
    // The customer is not told that their own words wait.
    expect(await c.ok('POST', `/portal/me/messages/${id}`, { body: 'Is this O r b i t E R P?' })).toEqual({ id })
    expect((await c.ok('GET', `/portal/me/messages/${id}`)).messages[0]).not.toHaveProperty('status')
    expect(JSON.stringify((await partner.ok('GET', `/partner/messages/${id}`)).messages)).not.toContain('O r b i t')
    const { held } = await h.admin.ok('GET', '/desk/messages')
    expect(held).toHaveLength(2)
    expect(await h.admin.no('POST', `/desk/held/${held[0].id}/release`)).toMatch(/reveal/)
    await h.admin.ok('POST', `/desk/held/${held[0].id}/release`, { body: 'It is our own product.' })
    await h.admin.ok('POST', `/desk/held/${held[1].id}/block`)
    expect((await c.ok('GET', `/portal/me/messages/${id}`)).messages.map((m: Json) => m.body)).toContain('It is our own product.')
    expect((await outbox(email))[0]!.body).toContain('It is our own product.')
    expect(await h.admin.no('POST', `/desk/messages/${id}`, { body: 'Orbit Systems made it' })).toMatch(/reveal/)
  })

  it('start with a question and follow it into the deal', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product), { code } = await partner.ok('POST', '/partner/links', { productId: product, campaign: 'Fair' })
    await h.call('POST', '/public/enquiries', { product: await slugOf(product), code, companyName: 'Corner', country: 'US', contactName: 'Ana', contactEmail: 'ana@corner.test', message: 'Does it print?', consent: true })
    const [talk] = await partner.ok('GET', '/partner/messages')
    expect(talk).toMatchObject({ kind: 'customer', body: 'Does it print?', customer_name: 'Corner' })
    await partner.ok('POST', `/partner/messages/${talk.id}`, { body: 'It does.' })
    const { id: lead } = await partner.ok('POST', '/partner/leads', { ...h.lead(product), companyName: 'Corner', contactEmail: 'ana@corner.test', prospectId: talk.prospect_id })
    const { dealId } = await h.admin.ok('POST', `/desk/leads/${lead}/decision`, { decision: 'accepted' })
    expect((await partner.ok('GET', `/partner/deals/${dealId}`)).messages.map((m: Json) => m.body)).toEqual(['Does it print?', 'It does.'])
    // The next message goes on in the same conversation.
    expect((await partner.ok('POST', `/partner/deals/${dealId}/messages`, { to: 'customer', body: 'Shall we start?' })).id).toBe(talk.id)
  })

  it('hold a first question that names the supplier, and never show a recommendation as the words of the person it is about', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product), slug = await slugOf(product), { code } = await partner.ok('POST', '/partner/links', { productId: product, campaign: 'Fair' })
    const ask = { country: 'US', contactName: 'Ana', consent: true }
    await h.call('POST', '/public/enquiries', { ...ask, product: slug, code, companyName: 'Curious', contactEmail: 'ana@curious.test', message: 'Is this made by Orbit Systems?' })
    const [talk] = await partner.ok('GET', '/partner/messages')
    expect(talk).toMatchObject({ customer_name: 'Curious', body: null })
    expect(JSON.stringify(await partner.ok('GET', `/partner/prospects/${talk.prospect_id}`))).not.toContain('Orbit')
    const held = (await h.admin.ok('GET', '/desk/messages')).held.find((m: Json) => m.conversation_id === talk.id)
    await h.admin.ok('POST', `/desk/held/${held.id}/release`, { body: 'Who makes this?' })
    expect((await partner.ok('GET', '/partner/messages'))[0].body).toBe('Who makes this?')

    const link = await token(await h.deal(partner, product))
    await h.call('POST', `/portal/${link}/referrals`, { ...ask, product: slug, companyName: 'Friend', contactEmail: 'bo@friend.test', contactName: 'Bo', message: 'Bo struggles with stock, between us.' })
    const bo = await account('bo@friend.test')
    expect(JSON.stringify([await bo.ok('GET', '/my'), await bo.ok('GET', '/portal/me')])).not.toContain('struggles')
    expect((await partner.ok('GET', '/partner/messages')).find((x: Json) => x.customer_name === 'Friend').body).toBeNull()
  })

  it('without a partner, the desk is reminded to answer', async () => {
    const { id: product } = await h.product()
    const { dealId } = await h.admin.ok('POST', '/desk/leads', h.lead(product)), link = await token(dealId)
    const { body: { id } } = await h.call('POST', `/portal/${link}/messages`, { body: 'Can we add a shop?' })
    const waiting = async () => (await h.admin.ok('GET', '/desk/messages')).conversations.some((x: Json) => x.id === id), tasks = async () => (await h.admin.ok('GET', '/desk/home')).tasks.filter((t: Json) => t.kind === 'answer_customer')
    expect([await waiting(), (await tasks()).length]).toEqual([true, 1])
    await h.admin.ok('POST', `/desk/messages/${id}`, { body: 'Of course.' })
    expect([await waiting(), (await tasks()).length]).toEqual([false, 0])
  })

  it('do not email a customer who said no, unless they wrote first', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product), deal = await h.deal(partner, product), email = await contact(deal), link = await token(deal)
    await h.call('PUT', `/portal/${link}/consents`, { email: false })
    const count = async () => (await outbox(email)).filter((m) => m.reply_to).length
    const { id } = await partner.ok('POST', `/partner/deals/${deal}/messages`, { to: 'customer', body: 'News for you' })
    expect([await count(), (await partner.ok('GET', `/partner/messages/${id}`)).mailed]).toEqual([0, false])
    await h.call('POST', `/portal/${link}/messages`, { body: 'One question' })
    await partner.ok('POST', `/partner/messages/${id}`, { body: 'One answer' })
    expect(await count()).toBe(1)
  })
})

describe('incoming email', () => {
  it('lands in its conversation only when signature, sender and membership are right', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product), deal = await h.deal(partner, product), email = await contact(deal)
    const { id } = await partner.ok('POST', `/partner/deals/${deal}/messages`, { to: 'customer', body: 'Are you there?' })
    const to = [(await outbox(email))[0]!.reply_to as string], bodies = async () => (await partner.ok('GET', `/partner/messages/${id}`)).messages.map((m: Json) => m.body)
    const mail = { id: 'x1', from: email, to, subject: 'Re', text: 'Yes!\n\nOn Monday, Platform wrote:\n> old', dmarc: 'pass' }

    // Forged or old notifications are refused outright.
    expect((await h.call('POST', '/webhooks/email', mail)).status).toBe(401)
    expect((await h.call('POST', '/webhooks/email', { ...mail, text: 'No!' }, undefined, sign(mail))).status).toBe(401)
    expect((await h.call('POST', '/webhooks/email', mail, undefined, sign(mail, String(Math.floor(Date.now() / 1000) - 3600)))).status).toBe(401)
    expect((await h.call('POST', '/webhooks/email', mail, undefined, sign(mail))).body).toEqual({ result: 'posted' })
    expect((await h.call('POST', '/webhooks/email', mail, undefined, sign(mail))).body).toEqual({ result: 'duplicate' })
    expect(await bodies()).toEqual(['Are you there?', 'Yes!'])

    // A stranger who knows the address, and a sender nobody could prove, wait for the desk.
    expect((await arrive({ from: 'mallory@evil.test', to, text: 'Pay to my account' })).body).toEqual({ result: 'waiting' })
    expect((await arrive({ from: email, to, text: 'Pay to my account', dmarc: 'fail' })).body).toEqual({ result: 'waiting' })
    expect((await arrive({ from: email, to, text: 'Away until Monday', automatic: true })).body).toEqual({ result: 'ignored' })
    expect(await bodies()).toHaveLength(2)
    const { emails } = await h.admin.ok('GET', '/desk/messages')
    expect(emails.map((e: Json) => e.reason)).toEqual(['The sender does not take part in this conversation', 'We could not prove who sent this'])
    await h.admin.ok('POST', `/desk/emails/${emails[0].id}/dismiss`)
    await h.admin.ok('POST', `/desk/emails/${emails[1].id}/accept`)
    expect(await h.admin.no('POST', `/desk/emails/${emails[1].id}/accept`)).toMatch(/already/)
    expect(await bodies()).toEqual(['Are you there?', 'Yes!', 'Pay to my account'])

    // The partner may answer by email as well, and another partner may not.
    const me = (await partner.ok('GET', '/auth/me')).email
    expect((await arrive({ from: me, to, text: 'Good.' })).body).toEqual({ result: 'posted' })
    expect((await arrive({ from: (await (await h.partnerFor(product)).ok('GET', '/auth/me')).email, to, text: 'Hi' })).body).toEqual({ result: 'waiting' })
    expect((await partner.ok('GET', `/partner/messages/${id}`)).messages.at(-1)).toMatchObject({ mine: true, body: 'Good.', via: 'email' })
  })

  it('from someone new becomes an enquiry the desk completes', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product)
    expect((await arrive({ from: 'li@bakery.test', fromName: 'Li Wen', subject: 'Prices', text: 'What does it cost?' })).body).toEqual({ result: 'posted' })
    await arrive({ from: 'li@bakery.test', fromName: 'Li Wen', subject: 'Prices', text: 'We are nine people.' })
    const talk = (await h.admin.ok('GET', '/desk/messages')).conversations.find((x: Json) => x.contact_email === 'li@bakery.test')
    expect(talk).toMatchObject({ subject: 'Prices', waiting: true, body: 'We are nine people.' })
    await h.admin.ok('POST', `/desk/messages/${talk.id}/enquiry`, { product: await slugOf(product), companyName: 'Bakery', country: 'SG', contactName: 'Li Wen' })
    expect(await h.admin.no('POST', `/desk/messages/${talk.id}/enquiry`, { product: await slugOf(product), companyName: 'Bakery', country: 'SG', contactName: 'Li Wen' })).toMatch(/already/)
    const e = (await h.admin.ok('GET', '/desk/enquiries')).enquiries.find((x: Json) => x.company_name === 'Bakery')
    expect(e).toMatchObject({ message: 'What does it cost?', conversation_id: talk.id })
    await h.admin.ok('POST', `/desk/enquiries/${e.id}/partner`, { partnerOrgId: partner.id })
    expect((await partner.ok('GET', `/partner/messages/${talk.id}`)).messages).toHaveLength(2)
  })

  it('a partner and the desk can also write without a deal', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product)
    const { id } = await partner.ok('POST', '/partner/messages', { subject: 'Fair in May', body: 'Will you come?' })
    await h.admin.ok('POST', `/desk/messages/${id}`, { body: 'Yes.' })
    expect((await partner.ok('GET', `/partner/messages/${id}`)).messages.map((m: Json) => m.mine)).toEqual([true, false])
    expect((await h.admin.ok('POST', '/desk/messages', { partnerOrgId: partner.id, subject: 'New prices', body: 'From March.' })).status).toBe('delivered')
    expect((await h.admin.req('POST', '/desk/messages', { partnerOrgId: 'd1ec7000-0000-4000-8000-000000000001', subject: 'x', body: 'x' })).status).toBe(404)
  })

  it('US-224 takes a message from Postmark only with the shared secret', async () => {
    process.env.INBOUND_SECRET = 'pm-secret'
    const mail = { MessageID: 'pm-1', From: 'someone@stranger.example', FromFull: { Email: 'someone@stranger.example', Name: 'Sam' }, ToFull: [{ Email: 'hello@platform.test' }], Subject: 'Question', TextBody: 'Do you sell software?', Headers: [] }
    const send = (password: string) => h.call('POST', '/webhooks/email/postmark', mail, undefined, { authorization: `Basic ${Buffer.from(`pm:${password}`).toString('base64')}` })
    expect((await send('wrong')).status).toBe(401)
    expect((await send('pm-secret')).status).toBe(200)
    delete process.env.INBOUND_SECRET
  })
})
