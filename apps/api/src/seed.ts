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

try {
  await loadReference(db, { name: 'Nadia Karim', email: 'desk@demo.test', password: PASSWORD }, process.env.PLATFORM_NAME ?? 'Referral Program')
  if (await db.system((tx) => tx.row(`SELECT 1 FROM core.organizations WHERE kind <> 'platform'`))) throw new Error('The database already has data. Run "pnpm db:reset" first.')
  const desk = as((await http('POST', '/auth/login', { email: 'desk@demo.test', password: PASSWORD })).token)

  const join = async (kind: string, orgName: string, country: string, name: string, email: string, more: object = {}, approve = true) => {
    const { token } = await http('POST', '/auth/register', { kind, orgName, country, name, email, password: PASSWORD, ...more })
    const org = (await desk('GET', '/desk/approvals')).organizations.find((o: Json) => o.email === email)
    if (approve) await desk('POST', `/desk/organizations/${org.id}/approve`)
    return Object.assign(as(token), { id: org.id as string })
  }
  const orbit = await join('supplier', 'Orbit Systems Ltd.', 'BD', 'Sami Haque', 'orbit@demo.test', { website: 'https://orbitsys.example', brandWords: ['OrbitERP'], about: 'ERP and HR software' })
  const vega = await join('supplier', 'Vega Cloudworks', 'SG', 'Mei Tan', 'vega@demo.test', { website: 'https://vegacloud.example' })
  const forge = await join('supplier', 'Forgeline Machinery', 'DE', 'Jonas Weber', 'forge@demo.test', { website: 'https://forgeline.example' })
  await join('supplier', 'Brightpath Training', 'GB', 'Ella Moss', 'brightpath@demo.test', { about: 'Sales training for small companies' }, false)
  const rafi = await join('partner', 'Rafi Consulting', 'BD', 'Rafi Ahmed', 'rafi@demo.test', { industries: ['Manufacturing', 'Textiles'], about: 'ERP advisor to garment factories' })
  const lumen = await join('partner', 'Lumen Partners', 'SG', 'Priya Nair', 'lumen@demo.test', { industries: ['Retail', 'Logistics'] })
  await join('partner', 'Okafor Sales', 'NG', 'Chidi Okafor', 'chidi@demo.test', { industries: ['Hospitality'] }, false)

  const { categories } = await orbit('GET', '/supplier/offers')
  const cat = (name: string) => categories.find((c: Json) => c.name === name).id
  const list = async (supplier: typeof orbit, offer: object, product: object) => {
    const { id: offerId } = await supplier('POST', '/supplier/offers', { whiteLabelAllowed: true, ...offer })
    await desk('POST', `/desk/offers/${offerId}/approve`)
    const { id } = await desk('POST', '/desk/products', { offerId, brandMode: 'platform', salesControl: 'shared', ...product })
    await desk('POST', `/desk/products/${id}/publish`, { filesRebranded: true, metadataRemoved: true, neutralDemoAddress: true, noCompanyLinks: true })
    return id as string
  }
  const pct = (key: string, rate: number, ...triggers: string[]) => ({ key, kind: 'percent', rateBps: rate * 100, triggers })
  const erp = await list(orbit, { title: 'OrbitERP Cloud', description: 'Finance, stock, production and payroll.', categoryId: cat('Business software'), billing: 'monthly', currency: 'BDT', pricingModel: 'net', netPrice: '75000' },
    { name: 'Business Suite', summary: 'Finance, stock, production and payroll in one system', description: 'One system for finance, stock, production and payroll. Best for manufacturers with 50 to 500 staff and more than one site. Setup takes about six weeks and includes training.', workflow: 'subscription', price: '100000', commission: [pct('Lifetime share', 10, 'first_sale', 'recurring', 'upsell')] })
  const hr = await list(vega, { title: 'Vega People', description: 'HR and attendance.', categoryId: cat('Business software'), billing: 'monthly', currency: 'USD', pricingModel: 'net', netPrice: '280' },
    { name: 'People Desk', summary: 'HR records, attendance and leave for growing teams', description: 'HR records, attendance, leave and payslips. Suits companies with 20 to 300 staff. Live in a week.', workflow: 'subscription', price: '400', commission: [{ key: 'Welcome fee', kind: 'fixed', amount: '30', triggers: ['first_sale'], maxPeriods: 1 }, pct('Monthly share', 12, 'recurring')] })
  const route = await list(vega, { title: 'Vega Fleet', description: 'Delivery planning.', categoryId: cat('Logistics and supply chain'), billing: 'annual', currency: 'USD', pricingModel: 'share', listPrice: '3600', totalCommissionBps: 2500 },
    { name: 'Route Planner', summary: 'Plan deliveries and track drivers from one screen', description: 'Plans daily routes, tracks drivers and proves delivery. For fleets of 5 vehicles or more.', workflow: 'subscription', commission: [pct('First year', 15, 'first_sale'), pct('Renewals', 8, 'renewal')] })
  await list(forge, { title: 'FL-200 Packing Line', description: 'Semi-automatic packing line.', categoryId: cat('Machinery and equipment'), billing: 'one_time', currency: 'USD', pricingModel: 'share', listPrice: '48000', totalCommissionBps: 1600 },
    { name: 'FL-200 Packing Line', summary: 'Semi-automatic packing for food and consumer goods', description: 'Packs up to 40 units a minute. Price includes installation and a 24-month warranty.', brandMode: 'supplier', salesControl: 'supplier_led', workflow: 'goods', commission: [{ key: 'Sale', kind: 'tiered', tiers: [{ from: '0', rateBps: 500 }, { from: '100000', rateBps: 700 }], triggers: ['first_sale', 'upsell'] }] })
  await vega('POST', '/supplier/offers', { title: 'Vega ERP', description: 'Finance and stock.', categoryId: cat('Business software'), billing: 'monthly', currency: 'BDT', pricingModel: 'net', netPrice: '70000', whiteLabelAllowed: true })

  const sell = async (partner: typeof rafi, productId: string, pitch: string, approve = true) => {
    await partner('POST', `/partner/products/${productId}/apply`, { agreementVersion: 1, pitch })
    if (approve) await desk('POST', `/desk/partnerships/${(await desk('GET', '/desk/approvals')).partnerships.find((p: Json) => p.status === 'applied').id}/decision`, { status: 'approved' })
  }
  await sell(rafi, erp, 'I advise 14 garment factories.')
  await sell(rafi, hr, 'My factory clients also need HR.')
  await sell(lumen, hr, 'We serve 60 retail chains.')
  await sell(lumen, route, 'Logistics is our main practice.')
  await sell(lumen, erp, 'Two clients are expanding to Bangladesh.')

  const lead = async (partner: typeof rafi, productId: string, companyName: string, country: string, website: string, contactName: string, requirement: string, expectedValue: string) =>
    partner('POST', '/partner/leads', { productId, companyName, country, website, contactName, contactEmail: `${contactName.split(' ')[0]!.toLowerCase()}@${website}`, contactPhone: '+880 1700 000000', requirement, expectedValue, consent: true })
  const accept = async (supplier: typeof orbit, l: Json) => { await supplier('POST', `/supplier/leads/${l.id}/response`, { canServe: true }); return (await desk('POST', `/desk/leads/${l.id}/decision`, { decision: 'accepted' })).dealId as string }
  const payAll = async (token: string) => { for (const i of (await http('GET', `/pay/${token}`)).invoices) if (i.status === 'open') await http('POST', `/pay/${token}/invoices/${i.id}`) }

  // A monthly customer who has been paying since the start.
  const abc = await accept(orbit, await lead(rafi, erp, 'ABC Manufacturing Ltd.', 'BD', 'abc-manufacturing.example', 'Karim Uddin', '5 branches, 120 users. Replacing spreadsheets for stock and payroll.', '1200000'))
  await days(2)
  await rafi('POST', `/partner/deals/${abc}/activities`, { kind: 'meeting', summary: 'Met the owner and finance head. Stock accuracy is the main pain.', nextStep: 'Arrange a demo of the stock module' })
  await rafi('POST', `/partner/deals/${abc}/stage`, { to: 'qualified', evidence: { need: 'Budget approved by the owner' } })
  await orbit('POST', `/supplier/deals/${abc}/messages`, { body: 'Happy to demo the stock module. Does the customer use barcode scanners today?' })
  await rafi('POST', `/partner/deals/${abc}/messages`, { body: 'Yes, in two of the five branches.' })
  await days(3)
  await orbit('POST', `/supplier/deals/${abc}/stage`, { to: 'demo_done', evidence: { demoDate: new Date(now).toISOString().slice(0, 10), outcome: 'Customer asked for a custom quote' } })
  await rafi('POST', `/partner/deals/${abc}/stage`, { to: 'proposal' })
  await days(4)
  const abcOrder = await desk('POST', `/desk/deals/${abc}/win`, { quantity: 1, taxBps: 500 })
  await payAll(abcOrder.customerToken)
  await days(10)
  await orbit('POST', `/supplier/orders/${abcOrder.orderId}/delivered`, { note: 'Go-live complete' })

  const harbor = await accept(vega, await lead(lumen, route, 'Harbor Freight Lines', 'SG', 'harborfreight.example', 'Wei Lim', '22 vans. Wants proof of delivery.', '3600'))
  await days(8)
  const harborOrder = await desk('POST', `/desk/deals/${harbor}/win`, { quantity: 1, taxBps: 900 })
  await payAll(harborOrder.customerToken)
  await days(4)
  await vega('POST', `/supplier/orders/${harborOrder.orderId}/delivered`, {})
  const settle = async () => {
    await desk('POST', '/desk/payouts', {})
    for (const p of (await desk('GET', '/desk/money')).payouts) if (p.status === 'processing') await desk('POST', `/desk/payouts/${p.id}/settle`, { status: 'paid', bankReference: `TRF-${p.ref}` })
  }
  for (let i = 0; i < 2; i++) { await days(31); await payAll(abcOrder.customerToken); await settle() }

  // Work in progress.
  const kit = await accept(vega, await lead(lumen, hr, 'Kite & Co Retail', 'SG', 'kiteretail.example', 'Aisha Rahman', '80 staff over 6 shops, paper timesheets.', '4800'))
  await lumen('POST', `/partner/deals/${kit}/stage`, { to: 'qualified', evidence: { need: 'Owner wants to start next month' } })
  await vega('POST', `/supplier/deals/${kit}/messages`, { body: 'We can import their staff list from a spreadsheet.' })
  await vega('POST', `/supplier/deals/${kit}/messages`, { body: 'Quicker by phone: call me on +65 6555 0101 or see vegacloud.example/people' })
  await days(20)
  const delta = await accept(vega, await lead(rafi, hr, 'Delta Foods Export', 'AE', 'deltafoods.example', 'Omar Said', '150 staff on shifts.', '4800'))
  await rafi('POST', `/partner/deals/${delta}/activities`, { kind: 'call', summary: 'Intro call. Wants to compare two options.', nextStep: 'Send feature summary' })
  await lead(rafi, erp, 'Greenfield Textiles', 'BD', 'greenfieldtex.example', 'Farah Islam', '3 plants, wants production planning.', '1200000')
  await lead(lumen, erp, 'Greenfield Textiles Ltd', 'BD', 'www.greenfieldtex.example', 'Farah Islam', 'ERP for a textile group.', '1500000')
  now = realNow
  await sweep()
  console.log(`Demo data loaded. Sign in with password "${PASSWORD}":\n  desk@demo.test    platform\n  rafi@demo.test    sales partner\n  lumen@demo.test   sales partner\n  orbit@demo.test   company (hidden)\n  vega@demo.test    company (hidden)\n  forge@demo.test   company (own brand)\nCustomer page: /pay/${abcOrder.customerToken}`)
} finally {
  await app.close()
}
