import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, Harness, HIDDEN, type Json, type Reply } from './harness.ts'

/** One customer from a referral link to a rating, touching every module, with the company hidden all the way. */
const h = new Harness()
let product: { id: string; supplier: Client; offerId: string }
let partner: Client & { id: string }
let slug: string, code: string, deal: string, portal: string, quoteId: string, orderId: string, optionId: string, courseId: string, demoId: string
let model: Server, modelText = 'A short honest email.', asked: Json
const file = (label: string) => ({ label, mime: 'text/plain', data: Buffer.from(`${label} text`).toString('base64') })
const later = (days: number) => new Date(h.now.getTime() + days * 86_400_000).toISOString()

beforeAll(async () => {
  // Stands in for the assistant's model, so no key and no network are needed.
  model = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => { body += d }).on('end', () => {
      asked = JSON.parse(body)
      res.setHeader('content-type', 'application/json').end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'stand-in', content: [{ type: 'text', text: modelText }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 100, output_tokens: 20 } }))
    })
  }).listen(0, '127.0.0.1')
  await new Promise((r) => model.once('listening', r))
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(model.address() as AddressInfo).port}`
  process.env.ANTHROPIC_API_KEY = 'test-only'
  h.now = new Date()
  await h.start('partner_platform_test_journey')
  product = await h.product()
  partner = await h.partnerFor(product.id)
  slug = (await partner.ok('GET', '/partner/products')).products[0].slug
})
afterAll(() => { model.close(); return h.stop() })

const customer = (method: string, path: string, body?: unknown) => h.call(method, `/portal/${portal}${path}`, body)
async function customerOk(method: string, path: string, body?: unknown): Promise<Json> {
  const r = await customer(method, path, body)
  if (r.status >= 300) throw new Error(`${method} ${path} → ${r.status} ${r.text}`)
  return r.body
}

describe('before the sale', () => {
  it('a listing gets details, options and exact volume discounts', async () => {
    await h.admin.ok('PUT', `/desk/products/${product.id}`, { productType: 'saas', industries: ['Retail'], segments: ['Small business'], features: ['Stock', 'Payroll'], maxDiscountBps: 1000, volumeBreaks: [{ fromQuantity: 10, discountBps: 500 }], onboarding: ['Create workspace', 'Import data'] })
    await h.admin.ok('POST', `/desk/products/${product.id}/options`, { name: 'Setup and training', unitPrice: '500', unitNet: '300' })
    optionId = (await partner.ok('GET', `/partner/products/${slug}`)).options[0].id
    expect((await h.call('GET', '/public/products?q=business&industry=Retail')).body.products).toHaveLength(1)
    expect((await h.call('GET', '/public/products?industry=Farming')).body.products).toHaveLength(0)
  })

  it('sales material is checked before partners see it', async () => {
    const { id } = await product.supplier.ok('POST', `/supplier/offers/${product.offerId}/content`, { kind: 'objection', title: 'Too expensive', body: 'OrbitERP replaces three tools.' })
    expect((await partner.ok('GET', `/partner/products/${slug}`)).content).toHaveLength(0)
    expect(await h.admin.no('POST', `/desk/content/${id}/approve`, {})).toMatch(/reveal/)
    await h.admin.ok('POST', `/desk/content/${id}/approve`, { body: 'It replaces three tools.' })
    expect((await partner.ok('GET', `/partner/products/${slug}`)).content[0].body).toBe('It replaces three tools.')
    // An objection guide is for partners only. The public page shows only public kinds.
    await h.admin.ok('POST', `/desk/products/${product.id}/content`, { kind: 'faq', title: 'How long is setup?', body: 'Two weeks.' })
    expect((await h.call('GET', `/public/products/${slug}`)).body.content.map((c: Json) => c.kind)).toEqual(['faq'])
  })

  it('a partner must pass the training before registering a lead', async () => {
    courseId = (await h.admin.ok('POST', '/desk/courses', { productId: product.id, title: 'Selling the suite', summary: 'Basics', passBps: 10000, validMonths: 12, lessons: [{ title: 'What it does', body: 'Finance and stock.' }], questions: [{ prompt: 'What does it do?', options: ['Games', 'Finance'], answer: 1 }] })).id
    await h.admin.ok('POST', `/desk/courses/${courseId}/status`, { status: 'published' })
    await h.admin.ok('PUT', `/desk/products/${product.id}`, { productType: 'saas', industries: ['Retail'], maxDiscountBps: 1000, volumeBreaks: [{ fromQuantity: 10, discountBps: 500 }], onboarding: ['Create workspace', 'Import data'], trainingRequired: true })
    expect(await partner.no('POST', '/partner/leads', h.lead(product.id))).toMatch(/training/i)
    const { course } = await partner.ok('GET', `/partner/courses/${courseId}`)
    expect(JSON.stringify(course.questions)).not.toContain('answer')
    await partner.ok('POST', `/partner/courses/${courseId}/lessons`, { lesson: 0 })
    expect((await partner.ok('POST', `/partner/courses/${courseId}/test`, { answers: [0] })).passed).toBe(false)
    expect((await partner.ok('POST', `/partner/courses/${courseId}/test`, { answers: [1] })).passed).toBe(true)
  })

  it('a referral link brings an enquiry into the partner\'s own list', async () => {
    code = (await partner.ok('POST', '/partner/links', { productId: product.id, campaign: 'Spring', headline: 'One place for your shop' })).code
    expect((await h.call('GET', `/public/links/${code}`)).body.page.headline).toBe('One place for your shop')
    const enquiry = { product: slug, companyName: 'Corner Shop', country: 'US', contactName: 'Ana Lee', contactEmail: 'ana@corner.example', contactPhone: '+15550102222', message: 'We need stock control for 4 shops', wantsDemo: true, code }
    expect((await h.call('POST', '/public/enquiries', enquiry)).status).toBe(422)
    const r = await h.call('POST', '/public/enquiries', { ...enquiry, consent: true })
    expect(r.status).toBe(201)
    const list = await partner.ok('GET', '/partner/prospects')
    expect(list.prospects[0]).toMatchObject({ name: 'Corner Shop', contacts: 1 })
    expect(list.links[0]).toMatchObject({ visits: 1, enquiries: 1 })
  })

  it('the lead becomes a deal and gets a score', async () => {
    const { prospects } = await partner.ok('GET', '/partner/prospects')
    deal = await h.deal(partner, product.id, { companyName: 'Corner Shop', website: 'corner.example', contactEmail: 'ana@corner.example', contactName: 'Ana Lee', prospectId: prospects[0].id, industry: 'Retail', expectedValue: '12000', expectedClose: later(40).slice(0, 10), channels: ['email', 'phone'] })
    const d = (await partner.ok('GET', `/partner/deals/${deal}`))
    expect(d.deal.score).toBeGreaterThan(0)
    expect(d.consents.filter((c: Json) => c.allowed).map((c: Json) => c.channel).sort()).toEqual(['email', 'phone'])
  })

  it('a demo is requested, planned, confirmed and held', async () => {
    demoId = (await partner.ok('POST', `/work/deals/${deal}/demos`, { mode: 'online', attendees: 'Ana Lee', focus: 'Stock control', preferredTimes: 'Mornings' })).id
    await product.supplier.ok('POST', `/work/demos/${demoId}/schedule`, { startsAt: later(3), minutes: 45 })
    expect(await partner.no('POST', `/work/demos/${demoId}/confirm`)).toMatch(/meeting link/)
    await h.admin.ok('POST', `/work/demos/${demoId}/schedule`, { startsAt: later(3), minutes: 45, meetingLink: 'https://meet.example/abc' })
    await partner.ok('POST', `/work/demos/${demoId}/confirm`)
    expect((await partner.req('GET', `/work/demos/${demoId}/calendar`)).text).toContain('BEGIN:VEVENT')
    h.advance(4)
    await product.supplier.ok('POST', `/work/demos/${demoId}/complete`, { attended: 'Ana Lee', outcome: 'Wants a quote', nextStep: 'Send a quote' })
  })
})

describe('quote, order and delivery', () => {
  it('an exact quote reaches the customer\'s private page', async () => {
    // 12 users at $1,000 plus $500 setup, less 5% for volume and 2% from the partner.
    const q = await partner.ok('POST', `/work/deals/${deal}/quotes`, { quantity: 12, options: [{ id: optionId, quantity: 1 }], discountBps: 200, scope: 'Twelve users and setup', terms: 'Paid each month' })
    quoteId = q.id
    const own = (await partner.ok('GET', `/partner/deals/${deal}`)).quotes[0]
    expect(JSON.stringify(own)).not.toMatch(/net/i)
    if (own.status === 'waiting_approval') await h.admin.ok('POST', `/desk/quotes/${quoteId}/decision`, { status: 'approved', taxBps: 0 })
    await partner.ok('POST', `/work/quotes/${quoteId}/send`)
    const mail = await h.db.system((tx) => tx.row(`SELECT body FROM core.outbox WHERE recipient = 'ana@corner.example' AND body LIKE '%/quotes/%' ORDER BY created_at DESC LIMIT 1`))
    portal = /\/c\/([\w-]+)\/quotes/.exec(mail!.body)![1]!
    const page = await customerOk('GET', `/quotes/${quoteId}`)
    expect(page.lines).toHaveLength(2)
    expect(page.subtotal_minor).toBe('1250000')
    expect(page.base_minor).toBe('1162500')
    expect((await partner.ok('GET', `/partner/deals/${deal}`)).quotes[0].status).toBe('viewed')
  })

  it('accepting makes one order, and a second attempt makes none', async () => {
    expect((await customer('POST', `/quotes/${quoteId}/accept`, { name: 'Ana Lee', title: 'Owner' })).status).toBe(422)
    const r = await customerOk('POST', `/quotes/${quoteId}/accept`, { name: 'Ana Lee', title: 'Owner', agree: true })
    orderId = r.orderId
    expect((await customer('POST', `/quotes/${quoteId}/accept`, { name: 'Ana Lee', title: 'Owner', agree: true })).status).toBe(422)
    const home = await customerOk('GET', '')
    expect(home.orders).toHaveLength(1)
    expect(home.invoices[0].total_minor).toBe('1162500')
  })

  it('the customer pays and the money splits exactly', async () => {
    const [invoice] = (await customerOk('GET', '')).invoices
    await customerOk('POST', `/invoices/${invoice.id}/pay`)
    expect((await customer('POST', `/invoices/${invoice.id}/pay`)).status).toBe(422)
    const items = (await partner.ok('GET', '/partner/earnings')).items
    expect(items.reduce((a: bigint, i: Json) => a + BigInt(i.amount_minor), 0n)).toBe(116250n)
    await h.checkBooks()
  })

  it('both sides finish the onboarding steps, then the customer rates', async () => {
    const { steps } = await customerOk('GET', '')
    expect(steps.map((s: Json) => s.title)).toEqual(['Create workspace', 'Import data'])
    expect((await customer('POST', `/orders/${orderId}/rating`, { stars: 5 })).status).toBe(422)
    for (const s of (await product.supplier.ok('GET', `/supplier/deals/${deal}`)).steps) await product.supplier.ok('POST', `/work/steps/${s.id}/done`)
    await product.supplier.req('POST', `/supplier/orders/${orderId}/delivered`, { note: 'Ready' })
    await customerOk('POST', `/orders/${orderId}/rating`, { stars: 5, comment: 'Great' })
    expect((await customer('POST', `/orders/${orderId}/rating`, { stars: 1 })).status).toBe(422)
    await customerOk('POST', `/demos/${demoId}/rating`, { stars: 4 })
  })

  it('support, consent, files and a recommendation work from the private page', async () => {
    const t = await customerOk('POST', '/tickets', { kind: 'support', subject: 'Printer', body: 'How do I add a printer?', orderId })
    expect(await product.supplier.ok('POST', `/account/tickets/${t.id}/messages`, { body: 'Orbit Systems support here.' })).toEqual({ status: 'held' })
    const held = (await h.admin.ok('GET', '/desk/tickets')).held[0]
    await h.admin.ok('POST', `/desk/ticket-messages/${held.id}/release`, { body: 'Open Settings, then Printers.' })
    expect((await customerOk('GET', `/tickets/${t.id}`)).messages.at(-1)).toMatchObject({ sender: 'Product Specialist', body: 'Open Settings, then Printers.' })
    await customerOk('PUT', '/consents', { phone: false })
    expect((await partner.ok('GET', `/partner/deals/${deal}`)).consents.find((c: Json) => c.channel === 'phone').allowed).toBe(false)
    await customerOk('POST', `/deals/${deal}/files`, { ...file('Purchase order'), purpose: 'purchase_order' })
    await customerOk('POST', '/referrals', { product: slug, companyName: 'Friend Ltd', country: 'US', contactName: 'Bo', contactEmail: 'bo@friend.example', message: 'Ana recommended this', consent: true })
    expect((await partner.ok('GET', '/partner/prospects')).prospects.map((p: Json) => p.name)).toContain('Friend Ltd')
  })
})

describe('numbers, documents and the assistant', () => {
  it('each side gets its own dashboard, statement and exports', async () => {
    h.advance(31); await h.payout(); await h.checkBooks()
    const mine = await partner.ok('GET', '/insights')
    expect(mine.funnel).toMatchObject({ leads: 1, demos: 1, quotes: 1, won: 1 })
    expect(mine.products[0].revenue).toBe('1162500')
    expect((await product.supplier.ok('GET', '/insights')).funnel).toMatchObject({ accepted: 1, won: 1 })
    const all = await h.admin.ok('GET', '/insights')
    expect(all.sales.reduce((a: bigint, r: Json) => a + BigInt(r.amount), 0n)).toBeGreaterThanOrEqual(1162500n)
    const month = h.now.toISOString().slice(0, 7)
    const [total] = (await partner.ok('GET', `/insights/statements/${month}`)).totals
    expect(BigInt(total.opening ?? 0) + BigInt(total.earned) + BigInt(total.returned) - BigInt(total.paid)).toBe(BigInt(total.closing))
    const csv = await partner.req('GET', '/insights/export/earnings')
    expect(csv.text).toContain('1162.50')
    for (const l of ['payouts', 'leads', 'deals', 'customers']) expect((await partner.req('GET', `/insights/export/${l}`)).status).toBe(200)
    for (const l of ['earnings', 'payouts', 'deals', 'orders']) expect((await product.supplier.req('GET', `/insights/export/${l}`)).status).toBe(200)
    for (const l of ['invoices', 'payables', 'payouts', 'ledger', 'leads']) expect((await h.admin.req('GET', `/insights/export/${l}`)).status).toBe(200)
    expect((await partner.req('GET', '/insights/export/ledger')).status).toBe(422)
  })

  it('the assistant gets no hidden fact, and a reply that names the company is not shown', async () => {
    expect((await partner.ok('POST', '/partner/assistant', { purpose: 'email', dealId: deal })).text).toBe('A short honest email.')
    expect(JSON.stringify(asked)).toContain('Corner Shop')
    for (const s of ['Orbit', 'orbitsys', '75000', 'margin']) expect(JSON.stringify(asked)).not.toContain(s)
    modelText = 'This is made by Orbit Systems.'
    expect(await partner.no('POST', '/partner/assistant', { purpose: 'answer', productId: product.id, question: 'Who makes it?' })).not.toMatch(/orbit/i)
  })

  it('every page of every side opens, and none names the hidden company', async () => {
    const seen: Array<[string, Reply]> = []
    const look = async (where: string, r: Promise<Reply>) => { const x = await r; expect(x.status, `${where} ${x.text.slice(0, 200)}`).toBeLessThan(300); seen.push([where, x]) }
    const ticket = await partner.ok('POST', '/account/tickets', { kind: 'other', subject: 'Question', body: 'Hello', dealId: deal })
    const prospect = (await partner.ok('GET', '/partner/prospects')).prospects[0].id
    const month = h.now.toISOString().slice(0, 7)
    for (const p of ['/partner/home', '/partner/products', `/partner/products/${slug}`, '/partner/prospects', `/partner/prospects/${prospect}`, '/partner/training', `/partner/courses/${courseId}`, '/partner/leads', '/partner/deals', `/partner/deals/${deal}`, '/partner/earnings', '/account', '/account/team', '/account/tasks', '/account/tickets', `/account/tickets/${ticket.id}`, '/account/integrations', '/insights', `/insights/statements/${month}`, '/insights/export/earnings', '/insights/export/deals', '/insights/export/leads', '/auth/me', '/auth/notifications', `/work/demos/${demoId}/calendar`]) await look(p, partner.req('GET', p))
    const home = await customerOk('GET', '')
    for (const p of ['', `/quotes/${quoteId}`, `/invoices/${home.invoices[0].id}`, `/tickets/${home.tickets[0].id}`, `/demos/${demoId}/calendar`]) await look(`portal ${p}`, customer('GET', p))
    for (const p of ['/public/products', `/public/products/${slug}`, '/public/partners', `/public/links/${code}`]) await look(p, h.call('GET', p))
    const emails = await h.db.system((tx) => tx.rows(`SELECT subject, body FROM core.outbox b WHERE recipient = 'ana@corner.example' OR org_id = $1`, [partner.id]))
    seen.push(['emails', { status: 200, body: emails, text: JSON.stringify(emails) }])
    const ids = (await h.db.system((tx) => tx.row(`SELECT o.id, o.ref FROM core.organizations o JOIN core.supplier_offers f ON f.supplier_org_id = o.id WHERE f.id = $1`, [product.offerId])))!
    for (const [where, r] of seen) for (const s of [HIDDEN.orgName, 'Orbit Systems', 'orbitsys', 'OrbitERP', product.offerId, ids.id, ids.ref, '75000', '30000"', 'net_price', 'unitNet', 'margin', 'supplier_org']) expect(r.text.toLowerCase().includes(s.toLowerCase()), `${where} reveals "${s}"`).toBe(false)

    for (const p of ['/supplier/home', '/supplier/offers', '/supplier/content', '/supplier/demos', '/supplier/partners', '/supplier/leads', '/supplier/deals', `/supplier/deals/${deal}`, '/supplier/money', '/account', '/account/team', '/account/tasks', '/account/tickets', `/insights/statements/${month}`]) {
      const r = await product.supplier.req('GET', p)
      expect(r.status, `${p} ${r.text.slice(0, 200)}`).toBe(200)
      // On a platform-branded product the company does not get the partner's or customer's address.
      expect(r.text, p).not.toMatch(/u\d+@partner\.test|ana@corner/)
    }
    for (const p of ['/desk/home', '/desk/approvals', '/desk/products', `/desk/products/${product.id}`, '/desk/content', `/desk/courses/${courseId}`, '/desk/leads', '/desk/deals', `/desk/deals/${deal}`, '/desk/demos', '/desk/quotes', '/desk/enquiries', '/desk/messages', '/desk/tickets', `/desk/tickets/${ticket.id}`, '/desk/money', '/desk/admin', '/desk/audit', `/desk/organizations/${partner.id}`]) { const r = await h.admin.req('GET', p); expect(r.status, `${p} ${r.text.slice(0, 200)}`).toBe(200) }
  })
})
