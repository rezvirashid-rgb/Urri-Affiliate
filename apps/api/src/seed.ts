import { createApp } from './app.ts'
import { loadReference } from './reference.ts'
import { Clock, Db } from './shared/core.ts'
import { SweepService } from './sweep.service.ts'

/** Loads reference data, then plays four months of fictional trading through the real API. */
if (process.env.NODE_ENV === 'production') throw new Error('Demo data is not for production')
process.env.SWEEP = 'off'
process.env.RATE_LIMITS = 'off'
const PASSWORD = 'demo-password-1'
const DAY = 86_400_000
const app = await createApp()
const clock = app.get(Clock)
const realNow = Date.now()
let now = realNow - 125 * DAY
clock.now = () => new Date(now)
await app.listen(0, '127.0.0.1')
const url = await app.getUrl()
const db = app.get(Db)

type Json = any
const http = async (method: string, path: string, body?: unknown, token?: string): Promise<Json> => {
  const r = await fetch(url + path, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text}`)
  return text ? JSON.parse(text) : undefined
}
const as = (token: string) => (method: string, path: string, body?: unknown) => http(method, path, body, token)
const sweep = () => app.get(SweepService).run()
const days = async (n: number) => { now += n * DAY; await sweep() }
const later = (n: number, hour = 9) => { const d = new Date(now + n * DAY); d.setUTCHours(hour, 0, 0, 0); return d.toISOString() }
/** The customer's private link is only ever sent by email, so read it from the outbox. */
const portalOf = async (email: string) => /\/c\/([\w-]+)/.exec((await db.system((tx) => tx.row(`SELECT body FROM core.outbox WHERE recipient = $1 AND body LIKE '%/c/%' ORDER BY created_at DESC LIMIT 1`, [email])))!.body)![1]!

try {
  await loadReference(db, { name: 'Nadia Karim', email: 'desk@demo.test', password: PASSWORD }, process.env.PLATFORM_NAME ?? 'Referral Program')
  // Demo accounts have no authenticator app, and one person can try every step.
  await db.system((tx) => tx.rows(`UPDATE core.settings SET value = 0 WHERE key IN ('require_two_step', 'second_person', 'training_needs_course')`))
  if (await db.system((tx) => tx.row(`SELECT 1 FROM core.organizations WHERE kind <> 'platform' AND id <> core.house()`))) throw new Error('The database already has data. Run "pnpm db:reset" first.')
  const desk = as((await http('POST', '/auth/login', { email: 'desk@demo.test', password: PASSWORD })).token)

  const join = async (orgName: string, country: string, name: string, email: string, more: object = {}, approve = true) => {
    const { token } = await http('POST', '/auth/register', { orgName, country, name, email, password: PASSWORD, acceptTerms: true, ...more })
    const org = (await desk('GET', '/desk/approvals')).organizations.find((o: Json) => o.email === email)
    if (approve) await desk('POST', `/desk/organizations/${org.id}/approve`)
    return Object.assign(as(token), { id: org.id as string })
  }
  // Where the products really come from. Only the desk sees these records.
  const buyFrom = async (name: string, country: string, contactName: string, contactEmail: string, more: object = {}): Promise<string> => (await desk('POST', '/desk/suppliers', { name, country, contactName, contactEmail, ...more })).id
  const orbit = await buyFrom('Orbit Systems Ltd.', 'BD', 'Sami Haque', 'sami@orbitsys.example', { website: 'https://orbitsys.example', brandWords: ['OrbitERP'], contactPhone: '+880 1700 555010', paymentTerms: 'Paid monthly, 15 days after the customer pays', contractUntil: later(400).slice(0, 10), notes: 'Sami answers fastest by phone. Price review every January.' })
  const vega = await buyFrom('Vega Cloudworks', 'SG', 'Mei Tan', 'mei@vegacloud.example', { website: 'https://vegacloud.example', brandWords: ['Vega People', 'Vega Fleet'], paymentTerms: 'Paid monthly', contractUntil: later(160).slice(0, 10) })
  const forge = await buyFrom('Forgeline Machinery', 'DE', 'Jonas Weber', 'jonas@forgeline.example', { website: 'https://forgeline.example', paymentTerms: '30 days after delivery' })
  await buyFrom('Brightpath Training', 'GB', 'Ella Moss', 'ella@brightpath.example', { notes: 'Offered us sales courses. No contract yet.' })
  const rafi = await join('Rafi Consulting', 'BD', 'Rafi Ahmed', 'rafi@demo.test', { industries: ['Manufacturing', 'Textiles'], about: 'ERP advisor to garment factories' })
  const lumen = await join('Lumen Partners', 'SG', 'Priya Nair', 'lumen@demo.test', { industries: ['Retail', 'Logistics'] })
  await join('Okafor Sales', 'NG', 'Chidi Okafor', 'chidi@demo.test', { industries: ['Hospitality'] }, false)

  const mira = await (async () => {
    const { link } = await lumen('POST', '/account/team/partners', { email: 'mira@demo.test', overrideBps: 1000 })
    const { token } = await http('POST', `/auth/invites/${link.split('/').pop()}`, { name: 'Mira Das', password: PASSWORD, orgName: 'Das Retail Advisory', country: 'IN' })
    const org = (await desk('GET', '/desk/approvals')).organizations.find((o: Json) => o.email === 'mira@demo.test')
    if (org.status !== 'active') await desk('POST', `/desk/organizations/${org.id}/approve`)
    return Object.assign(as(token), { id: org.id as string })
  })()
  await db.system((tx) => tx.rows(`UPDATE core.users SET email_verified_at = $1 WHERE email_verified_at IS NULL`, [new Date(now)]))
  const profile = (more: object) => ({ industries: [], segments: [], coverage: [], publicProfile: true, ...more })
  await rafi('PUT', '/account', profile({ partnerType: 'consultant', about: 'ERP advisor to garment factories', industries: ['Manufacturing', 'Textiles'], segments: ['Mid-size companies'], coverage: ['BD', 'AE'] }))
  await lumen('PUT', '/account', profile({ partnerType: 'agency', about: 'We help shops and delivery companies choose and start new software.', industries: ['Retail', 'Logistics'], segments: ['Small business', 'Mid-size companies'], coverage: ['SG', 'MY', 'BD'] }))
  await mira('PUT', '/account', profile({ partnerType: 'individual', about: 'Retail advisor', industries: ['Retail'], coverage: ['IN'] }))
  const accounts: Array<[typeof rafi, string, string, string]> = [[rafi, 'Rafi Ahmed', 'City Bank', 'BD'], [lumen, 'Lumen Partners', 'Harbour Bank', 'SG'], [mira, 'Mira Das', 'Metro Bank', 'IN']]
  for (const [i, [who, holder, institution, country]] of accounts.entries()) {
    await who('POST', '/account/payout-accounts', { method: 'bank', holder, institution, country, accountNumber: `00012345${6780 + i}` })
    const [account] = (await desk('GET', `/desk/organizations/${who.id}`)).payoutAccounts
    await desk('POST', `/desk/payout-accounts/${account.id}/decision`, { status: 'verified' })
  }
  for (const [i, [id, holder, institution, country]] of ([[orbit, 'Orbit Systems Ltd.', 'City Bank', 'BD'], [vega, 'Vega Cloudworks', 'Harbour Bank', 'SG']] as const).entries()) {
    await desk('POST', `/desk/suppliers/${id}/accounts`, { method: 'bank', holder, institution, country, accountNumber: `00098765${4320 + i}` })
    const [account] = (await desk('GET', `/desk/suppliers/${id}`)).accounts
    await desk('POST', `/desk/payout-accounts/${account.id}/decision`, { status: 'verified' })
  }
  await desk('POST', `/desk/suppliers/${orbit}/files`, { label: 'Reseller agreement (demo)', mime: 'text/plain', data: Buffer.from('Demo text. Put the signed agreement here.').toString('base64') })
  for (const [country, rateBps] of [['SG', 900], ['GB', 2000]]) await desk('POST', '/desk/tax-rates', { country, rateBps, note: 'Demo rate. Confirm with an accountant.' })

  const { categories } = await desk('GET', '/desk/products')
  const cat = (name: string) => categories.find((c: Json) => c.name === name).id
  const offerOf: Record<string, string> = {}
  const list = async (supplierId: string, supply: object, product: Json) => {
    const { id } = await desk('POST', '/desk/products', { supply: { supplierId, whiteLabelAllowed: true, ...supply }, brandMode: 'platform', salesControl: 'shared', ...product })
    await desk('POST', `/desk/products/${id}/publish`, { filesRebranded: true, metadataRemoved: true, neutralDemoAddress: true, noCompanyLinks: true })
    offerOf[id] = (await desk('GET', `/desk/products/${id}`)).product.offer_id
    return id as string
  }
  const pct = (key: string, rate: number, ...triggers: string[]) => ({ key, kind: 'percent', rateBps: rate * 100, triggers })
  const erp = await list(orbit, { categoryId: cat('Business software'), billing: 'monthly', currency: 'BDT', pricingModel: 'net', netPrice: '75000' },
    { name: 'Business Suite', summary: 'Finance, stock, production and payroll in one system', description: 'One system for finance, stock, production and payroll. Best for manufacturers with 50 to 500 staff and more than one site. Setup takes about six weeks and includes training.', workflow: 'subscription', price: '100000', commission: [pct('Lifetime share', 10, 'first_sale', 'recurring', 'upsell')] })
  const hr = await list(vega, { categoryId: cat('Business software'), billing: 'monthly', currency: 'USD', pricingModel: 'net', netPrice: '280' },
    { name: 'People Desk', summary: 'HR records, attendance and leave for growing teams', description: 'HR records, attendance, leave and payslips. Suits companies with 20 to 300 staff. Live in a week.', workflow: 'subscription', price: '400', commission: [{ key: 'Welcome fee', kind: 'fixed', amount: '30', triggers: ['first_sale'], maxPeriods: 1 }, pct('Monthly share', 12, 'recurring')] })
  const route = await list(vega, { categoryId: cat('Logistics and supply chain'), billing: 'annual', currency: 'USD', pricingModel: 'share', listPrice: '3600', totalCommissionBps: 2500 },
    { name: 'Route Planner', summary: 'Plan deliveries and track drivers from one screen', description: 'Plans daily routes, tracks drivers and proves delivery. For fleets of 5 vehicles or more.', workflow: 'subscription', commission: [pct('First year', 15, 'first_sale'), pct('Renewals', 8, 'renewal')] })
  await list(forge, { categoryId: cat('Machinery and equipment'), billing: 'one_time', currency: 'USD', pricingModel: 'share', listPrice: '48000', totalCommissionBps: 1600 },
    { name: 'FL-200 Packing Line', summary: 'Semi-automatic packing for food and consumer goods', description: 'Packs up to 40 units a minute. Price includes installation and a 24-month warranty.', brandMode: 'supplier', salesControl: 'supplier_led', workflow: 'goods', commission: [{ key: 'Sale', kind: 'tiered', tiers: [{ from: '0', rateBps: 500 }, { from: '100000', rateBps: 700 }], triggers: ['first_sale', 'upsell'] }] })
  const page = (more: object) => ({ productType: 'saas', maxDiscountBps: 500, attribution: 'lead_owner', recruitment: 'approval', allowCompeting: true, allowSubPartners: true, ...more })
  await desk('PUT', `/desk/products/${erp}`, page({ industries: ['Manufacturing', 'Textiles'], segments: ['Mid-size companies'], countries: ['BD', 'AE', 'SG', 'IN'], problems: 'Stock, production and payroll live in separate spreadsheets, so nobody trusts the numbers.', features: ['Stock for every branch', 'Production planning', 'Payroll and attendance', 'Finance reports', 'Barcode scanning'], alternatives: 'Costs less than international systems and needs no servers.', requirements: 'One person who knows the current stock lists.', support: 'Phone and email, Sunday to Thursday.', volumeBreaks: [{ fromQuantity: 5, discountBps: 500 }], onboarding: ['Create your workspace', 'Import stock and staff lists', 'Train the team'] }))
  await desk('PUT', `/desk/products/${hr}`, page({ industries: ['Retail', 'Hospitality'], segments: ['Small business', 'Mid-size companies'], problems: 'Paper timesheets cause wrong pay and long month-ends.', features: ['Staff records', 'Attendance by phone', 'Leave requests', 'Payslips'], requirements: 'A staff list in a spreadsheet.', support: 'Chat and email on working days.', maxDiscountBps: 1000, onboarding: ['Create your workspace', 'Import the staff list', 'Train shop managers'] }))
  await desk('PUT', `/desk/products/${route}`, page({ industries: ['Logistics'], problems: 'Drivers plan their own routes and customers call to ask where the van is.', features: ['Daily route plans', 'Live driver map', 'Proof of delivery'], onboarding: ['Add vehicles and drivers', 'Plan the first week'] }))
  const setup = async (product: string, name: string, unitPrice: string, unitNet: string | undefined, description: string) => desk('POST', `/desk/products/${product}/options`, { name, unitPrice, unitNet, description })
  await setup(hr, 'Data import', '250', '150', 'We move your staff records for you.')
  await setup(hr, 'Manager training', '180', '100', 'A two-hour online class.')
  await setup(erp, 'On-site training', '60000', '40000', 'Two days at your office.')
  await desk('PUT', `/desk/products/${hr}/featured`, { until: new Date(realNow + 60 * DAY).toISOString() })
  for (const [product, kind, title, body] of [[erp, 'objection', 'It costs more than our spreadsheets', 'Ask what one wrong stock count costs. Most factories we help lose more than a month of fees on a single late order.'], [hr, 'faq', 'How long does it take to start?', 'About one week. You send the staff list and we do the rest.'], [hr, 'script', 'First call', 'Ask how many people work in shifts, who prepares the payroll and how long the month-end takes.'], [erp, 'success_story', 'A garment factory with five branches', 'Stock counts went from three days to four hours in the first quarter.'], [route, 'overview', 'Route Planner on one page', 'Plan the day, follow the vans and keep the proof of delivery.']] as const) await desk('POST', `/desk/products/${product}/content`, { kind, title, body })
  const { id: course } = await desk('POST', '/desk/courses', { productId: hr, title: 'Selling People Desk', summary: 'Who needs it, what to ask and how to answer', passBps: 6000, validMonths: 12, lessons: [{ title: 'Who needs it', body: 'Companies with 20 to 300 staff who work in shifts. Look for paper timesheets and late payslips.' }, { title: 'What to ask first', body: 'How do you know who worked yesterday?\nWho prepares the payroll, and how long does it take?' }],
    questions: [{ prompt: 'Which company fits best?', options: ['A freelancer', 'A chain with 80 staff on shifts', 'A company that wants its own servers'], answer: 1 }, { prompt: 'How long does the start take?', options: ['About one week', 'About six months'], answer: 0 }] })
  await desk('POST', `/desk/courses/${course}/status`, { status: 'published' })
  // Another place to buy the ERP, in case the first one raises its price.
  await desk('POST', `/desk/suppliers/${vega}/offers`, { title: 'Vega ERP', description: 'Finance and stock.', categoryId: cat('Business software'), billing: 'monthly', currency: 'BDT', netPrice: '70000' })

  const sell = async (partner: typeof rafi, productId: string, pitch: string, approve = true) => {
    await partner('POST', `/partner/products/${productId}/apply`, { agreementVersion: 1, pitch })
    if (approve) await desk('POST', `/desk/partnerships/${(await desk('GET', '/desk/approvals')).partnerships.find((p: Json) => p.status === 'applied').id}/decision`, { status: 'approved' })
  }
  await sell(rafi, erp, 'I advise 14 garment factories.')
  await sell(rafi, hr, 'My factory clients also need HR.')
  await sell(mira, hr, 'I know 20 shop owners.')
  await sell(lumen, hr, 'We serve 60 retail chains.')
  for (const lesson of [0, 1]) await lumen('POST', `/partner/courses/${course}/lessons`, { lesson })
  await lumen('POST', `/partner/courses/${course}/test`, { answers: [1, 0] })
  await lumen('POST', '/partner/commitments', { productId: hr, name: 'Lumen Advisory', accept: true })
  await rafi('POST', `/partner/courses/${course}/lessons`, { lesson: 0 })
  await rafi('POST', `/partner/courses/${course}/lessons`, { lesson: 1 })
  await rafi('POST', `/partner/courses/${course}/test`, { answers: [1, 0] })
  await rafi('POST', '/partner/commitments', { productId: hr, name: 'Rafi Ahmed', accept: true })
  await sell(lumen, route, 'Logistics is our main practice.')
  await sell(lumen, erp, 'Two clients are expanding to Bangladesh.')

  let phone = 0
  const lead = async (partner: typeof rafi, productId: string, companyName: string, country: string, website: string, contactName: string, requirement: string, expectedValue: string, more: object = {}) =>
    partner('POST', '/partner/leads', { productId, companyName, country, website, contactName, contactEmail: `${contactName.split(' ')[0]!.toLowerCase()}@${website}`, contactPhone: `+880 1700 0001${10 + phone++}`, requirement, expectedValue, consent: true, channels: ['email', 'phone'], ...more })
  const accept = async (l: Json) => (await desk('POST', `/desk/leads/${l.id}/decision`, { decision: 'accepted' })).dealId as string
  const payAll = async (token: string) => { for (const i of (await http('GET', `/pay/${token}`)).invoices) if (i.status === 'open') await http('POST', `/pay/${token}/invoices/${i.id}`) }

  const meet = async (partner: typeof rafi, deal: string, focus: string, attendees: string, inDays: number) => {
    const { id } = await partner('POST', `/work/deals/${deal}/demos`, { mode: 'online', attendees, focus, preferredTimes: 'Mornings' })
    await desk('POST', `/work/demos/${id}/schedule`, { startsAt: later(inDays), minutes: 45, meetingLink: 'https://meet.example/demo' })
    await partner('POST', `/work/demos/${id}/confirm`)
    return id as string
  }

  // A monthly customer who has been paying since the start.
  const abc = await accept(await lead(rafi, erp, 'ABC Manufacturing Ltd.', 'BD', 'abc-manufacturing.example', 'Karim Uddin', '5 branches, 120 users. Replacing spreadsheets for stock and payroll.', '1200000'))
  await days(2)
  await rafi('POST', `/partner/deals/${abc}/activities`, { kind: 'meeting', summary: 'Met the owner and finance head. Stock accuracy is the main pain.', nextStep: 'Arrange a demo of the stock module' })
  await rafi('POST', `/partner/deals/${abc}/stage`, { to: 'qualified', evidence: { need: 'Budget approved by the owner' } })
  await desk('POST', `/desk/deals/${abc}/messages`, { body: 'Happy to demo the stock module. Does the customer use barcode scanners today?' })
  await rafi('POST', `/partner/deals/${abc}/messages`, { body: 'Yes, in two of the five branches.' })
  await rafi('POST', `/partner/deals/${abc}/messages`, { to: 'customer', body: 'Thank you for meeting me. Shall we show the stock module to your branch managers next week?' })
  await days(3)
  await desk('POST', `/desk/deals/${abc}/stage`, { to: 'demo_done', evidence: { demoDate: new Date(now).toISOString().slice(0, 10), outcome: 'Customer asked for a custom quote' } })
  await rafi('POST', `/partner/deals/${abc}/stage`, { to: 'proposal' })
  await days(4)
  const abcOrder = await desk('POST', `/desk/deals/${abc}/win`, { quantity: 1, taxBps: 500 })
  await payAll(abcOrder.customerToken)
  await days(10)
  await desk('POST', `/desk/orders/${abcOrder.orderId}/delivered`, { note: 'Go-live complete' })

  const harbor = await accept(await lead(lumen, route, 'Harbor Freight Lines', 'SG', 'harborfreight.example', 'Wei Lim', '22 vans. Wants proof of delivery.', '3600'))
  await days(8)
  const harborOrder = await desk('POST', `/desk/deals/${harbor}/win`, { quantity: 1, taxBps: 900 })
  await payAll(harborOrder.customerToken)
  await days(4)
  await desk('POST', `/desk/orders/${harborOrder.orderId}/delivered`, {})
  const settle = async () => {
    await desk('POST', '/desk/payouts', {})
    for (const p of (await desk('GET', '/desk/money')).payouts) if (p.status === 'processing') await desk('POST', `/desk/payouts/${p.id}/settle`, { status: 'paid', bankReference: `TRF-${p.ref}` })
  }
  // A customer who came through a demo, a quote and their own private page.
  const lotus = await accept(await lead(lumen, hr, 'Lotus Cafes', 'SG', 'lotuscafes.example', 'Hana Ong', '9 cafes, 70 staff, paper timesheets.', '4800', { industry: 'Hospitality', companySize: '70 people', origin: 'Trade fair' }))
  await lumen('POST', `/partner/deals/${lotus}/stage`, { to: 'qualified', evidence: { need: 'Budget is ready this quarter' } })
  const shown = await meet(lumen, lotus, 'Attendance by phone and payslips', 'Hana Ong, owner, and two shop managers', 2)
  await days(3)
  await desk('POST', `/work/demos/${shown}/complete`, { attended: 'Hana Ong and two managers', outcome: 'They want to start with all nine cafes', questions: 'Can staff clock in without internet?', nextStep: 'Send a quote' })
  const { options } = await lumen('GET', '/partner/products/people-desk')
  const { id: quote } = await lumen('POST', `/work/deals/${lotus}/quotes`, { quantity: 1, options: options.map((o: Json) => ({ id: o.id, quantity: 1 })), discountBps: 500, scope: 'People Desk for nine cafes, with data import and one training class.', terms: 'Billed every month. Cancel with 30 days of notice.' })
  if ((await desk('GET', '/desk/quotes')).find((q: Json) => q.id === quote).status === 'waiting_approval') await desk('POST', `/desk/quotes/${quote}/decision`, { status: 'approved', taxBps: 900 })
  await lumen('POST', `/work/quotes/${quote}/send`)
  const lotusPage = await portalOf('hana@lotuscafes.example'), hana = (method: string, path: string, body?: unknown) => http(method, `/portal/${lotusPage}${path}`, body)
  await hana('POST', `/demos/${shown}/rating`, { stars: 5, comment: 'Clear and to the point' })
  const { orderId: lotusOrder } = await hana('POST', `/quotes/${quote}/accept`, { name: 'Hana Ong', title: 'Owner', agree: true })
  const payLotus = async () => { for (const i of (await hana('GET', '')).invoices) if (i.status === 'open') await hana('POST', `/invoices/${i.id}/pay`) }
  await payLotus()
  await days(6)
  for (const s of (await desk('GET', `/desk/deals/${lotus}`)).steps) await desk('POST', `/work/steps/${s.id}/done`)
  await desk('POST', `/desk/orders/${lotusOrder}/delivered`, { note: 'All nine cafes are live' })
  await hana('POST', `/orders/${lotusOrder}/rating`, { stars: 4, comment: 'Quick start, helpful training' })
  for (let i = 0; i < 2; i++) { await days(31); await payAll(abcOrder.customerToken); await payLotus(); await settle() }

  // Work in progress.
  const kit = await accept(await lead(lumen, hr, 'Kite & Co Retail', 'SG', 'kiteretail.example', 'Aisha Rahman', '80 staff over 6 shops, paper timesheets.', '4800'))
  await lumen('POST', `/partner/deals/${kit}/stage`, { to: 'qualified', evidence: { need: 'Owner wants to start next month' } })
  await desk('POST', `/desk/deals/${kit}/messages`, { body: 'We can import their staff list from a spreadsheet.' })
  await lumen('POST', `/partner/deals/${kit}/messages`, { body: 'Great. The owner prefers a call: +65 6555 0101.' })
  await days(20)
  const delta = await accept(await lead(rafi, hr, 'Delta Foods Export', 'AE', 'deltafoods.example', 'Omar Said', '150 staff on shifts.', '4800'))
  await rafi('POST', `/partner/deals/${delta}/activities`, { kind: 'call', summary: 'Intro call. Wants to compare two options.', nextStep: 'Send feature summary' })
  await lead(rafi, erp, 'Greenfield Textiles', 'BD', 'greenfieldtex.example', 'Farah Islam', '3 plants, wants production planning.', '1200000')
  await lead(lumen, erp, 'Greenfield Textiles Ltd', 'BD', 'www.greenfieldtex.example', 'Farah Islam', 'ERP for a textile group.', '1500000')
  // Everyday work: own customers, referral links, tasks, support and things that wait for a decision.
  const { id: mill } = await rafi('POST', '/partner/prospects', { name: 'Meghna Knitwear', country: 'BD', city: 'Gazipur', industry: 'Textiles', size: '400 people', requirement: 'Wants to know stock at each site every evening', timeline: 'This year', origin: 'Client introduction', productId: erp })
  await rafi('POST', `/partner/prospects/${mill}/contacts`, { name: 'Shirin Akter', title: 'Finance head', email: 'shirin@meghna.example', phone: '+880 1700 000001', buyingRole: 'decision_maker', preferredChannel: 'phone', consent: true })
  await rafi('PUT', `/partner/prospects/${mill}/status`, { status: 'interested' })
  await rafi('POST', '/account/tasks', { title: 'Call Shirin Akter about a site visit', priority: 'high', dueAt: later(8), prospectId: mill })
  await rafi('POST', '/partner/prospects/import', { rows: [{ name: 'Padma Ceramics', country: 'BD', industry: 'Manufacturing' }, { name: 'Gulf Print House', country: 'AE', industry: 'Printing' }] })
  const { code } = await rafi('POST', '/partner/links', { productId: hr, campaign: 'Factory newsletter', headline: 'Payslips without the paperwork', message: 'I have used People Desk with two factories. Ask me anything.' })
  await http('GET', `/public/links/${code}`)
  const ask = (more: object) => http('POST', '/public/enquiries', { product: 'people-desk', contactPhone: '+971 50 000 0000', wantsDemo: true, consent: true, ...more })
  await ask({ code, companyName: 'Oasis Laundry', country: 'AE', contactName: 'Layla Nasser', contactEmail: 'layla@oasislaundry.example', message: '45 staff in two shifts. We need attendance and payslips.' })
  // Two customers without a partner's help: one the desk sold to itself, and one with an account.
  const own = await desk('POST', '/desk/leads', { productId: hr, companyName: 'Fjord Dental', country: 'NO', website: 'fjorddental.example', contactName: 'Ingrid Dahl', contactEmail: 'ingrid@fjorddental.example', requirement: 'Shifts and payslips for 30 people in three clinics.', consent: true })
  await payAll((await desk('POST', `/desk/deals/${own.dealId}/win`, { quantity: 1, taxBps: 2500 })).customerToken)
  const account = as((await http('POST', '/auth/register', { kind: 'customer', orgName: 'Lotus Cafes', country: 'SG', name: 'Hana Ong', email: 'hana@lotuscafes.example', password: PASSWORD })).token)
  await db.system((tx) => tx.rows(`UPDATE core.users SET email_verified_at = $1 WHERE email = 'hana@lotuscafes.example'`, [new Date(now)]))
  const { products: shelf } = await http('GET', '/public/products')
  for (const p of shelf.filter((x: Json) => x.id !== hr).slice(0, 2)) await account('POST', `/my/saved/${p.id}`)
  await account('POST', '/my/enquiries', { product: shelf.find((x: Json) => x.id !== hr).slug, message: 'Would this work next to People Desk? We have nine cafes.', wantsQuote: true, consent: true })
  await ask({ companyName: 'Penang Books', country: 'MY', contactName: 'Jun Ho', contactEmail: 'jun@penangbooks.example', message: 'Six shops. How long does the start take?' })
  await lumen('POST', `/work/deals/${kit}/quotes`, { quantity: 1, discountBps: 2000, scope: 'People Desk for six shops', terms: 'Billed every month' })
  await rafi('POST', `/account/deals/${delta}/comments`, { body: 'Omar decides alone. Keep emails short.' })
  await hana('POST', '/tickets', { kind: 'support', subject: 'A new cafe opens next month', body: 'Please tell us how to add the tenth cafe.', priority: 'normal', orderId: lotusOrder })
  await rafi('POST', '/account/tickets', { kind: 'co_marketing', subject: 'Shared stand at the textile fair', body: 'Could we share the cost of a stand?', priority: 'normal' })
  await desk('POST', `/desk/products/${route}/exclusivities`, { partnerOrgId: lumen.id, country: 'SG', endsAt: new Date(realNow + 180 * DAY).toISOString() })
  now = realNow
  await meet(rafi, delta, 'Shift planning for 150 staff', 'Omar Said, operations manager', 4)
  for (const [n, hour] of [[3, 8], [5, 10], [6, 13]]) await desk('POST', '/work/demo-slots', { offerId: offerOf[hr], startsAt: later(n!, hour), minutes: 45, mode: 'online' })
  // The desk's own hours, and two meetings booked from them: one by a visitor through a partner's link, one by a customer.
  const week = [1, 2, 3, 4, 5].flatMap((weekday) => [{ weekday, from: '09:00', to: '13:00' }, { weekday, from: '14:00', to: '18:00' }])
  await desk('PUT', '/desk/calendar', { timeZone: 'Asia/Dhaka', kinds: ['demo', 'call', 'setup', 'review'], meetingLink: 'https://meet.example/desk', hours: week })
  const free = async (kind: string, nth: number) => ({ kind, timeZone: 'Asia/Singapore', startsAt: (await http('GET', '/public/times')).find((k: Json) => k.kind === kind).times[nth] })
  await http('POST', '/public/bookings', { ...await free('demo', 9), product: 'people-desk', code, companyName: 'Harbour Clinic', country: 'SG', contactName: 'Mei Tan', contactEmail: 'mei@harbourclinic.example', note: 'We have 60 staff in three shifts.', consent: true })
  await account('POST', `/portal/me/deals/${lotus}/bookings`, { ...await free('review', 30), note: 'How the first months went' })
  // Someone looks after the cafes, and asks how they are doing every three months.
  const { customers } = await desk('GET', '/desk/customers'), cafes = customers.find((c: Json) => c.name.startsWith('Lotus')).id
  await desk('PUT', `/desk/customers/${cafes}/plan`, { managerId: (await desk('GET', `/desk/customers/${cafes}`)).team[0].id, checkInDays: 90 })
  await hana('POST', '/tickets', { kind: 'expansion', subject: 'People for the tenth cafe', body: 'We need 12 more people from next month.', orderId: lotusOrder })

  // Marketing: the desk's templates, one of them in Bangla, and a post that Rafi made.
  await desk('PUT', '/desk/marketing/brand', { colour: '#4338ca' })
  const template = (t: object) => desk('POST', '/desk/marketing/templates', { action: 'Ask for a demo', body: '{summary}', caption: '{product}: {summary}. Ask me for a short demo.', ...t })
  const { id: launch } = await template({ name: 'Introduce a product', format: 'square', layout: 'statement', colour: '#4338ca', headline: 'Meet {product}' })
  await template({ name: 'Flyer for a stand or a shop', format: 'a4', layout: 'frame', colour: '#1a6b43', headline: 'Less paper. More time for your business.', body: '{product}. {summary}.' })
  await template({ name: 'Payday story', productId: hr, format: 'story', layout: 'statement', colour: '#1e1b4b', headline: 'Payday without the paper pile', body: 'Attendance, leave and payslips in one place.' })
  await template({ name: 'বাংলা পোস্ট', productId: hr, format: 'landscape', layout: 'frame', colour: '#4338ca', headline: 'বেতন আর হাজিরা এখন এক জায়গায়', body: 'কাগজের ঝামেলা ছাড়াই কর্মীদের ছুটি, হাজিরা ও বেতন।', action: 'ডেমো দেখুন', caption: 'বেতন আর হাজিরার হিসাব এখন সহজ।' })
  await rafi('PUT', '/partner/marketing/brand', { colour: '#4338ca', contact: '+880 1700 000000, rafi@demo.test' })
  const post = await rafi('POST', '/partner/marketing/designs', { templateId: launch, productId: hr, campaign: 'Facebook, December' })
  await http('GET', `/public/links/${(await rafi('GET', `/partner/marketing/designs/${post.id}`)).design.code}`)
  await sweep()
  console.log(`Demo data loaded. Sign in with password "${PASSWORD}":\n  desk@demo.test    platform\n  rafi@demo.test    sales partner\n  lumen@demo.test   sales partner with a team\n  mira@demo.test    sales partner invited by lumen\nCustomer pages: /c/${lotusPage} and /pay/${abcOrder.customerToken}`)
} finally {
  await app.close()
}
