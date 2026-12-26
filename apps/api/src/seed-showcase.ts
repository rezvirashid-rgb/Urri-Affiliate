import { crc32, deflateSync } from 'node:zlib'
import { createApp } from './app.ts'
import { Clock, Db } from './shared/core.ts'
import { SweepService } from './sweep.service.ts'

/**
 * Fills a database that already holds the small demo set (seed.ts) with a year of fictional trading,
 * so that every screen looks like a working business. Everything goes through the real API.
 * All people, companies and figures are invented.
 */
if (process.env.NODE_ENV === 'production') throw new Error('Demo data is not for production')
process.env.SWEEP = 'off'
process.env.RATE_LIMITS = 'off'
const PASSWORD = 'demo-password-1'
const DAY = 86_400_000
const app = await createApp()
const clock = app.get(Clock)
const realNow = Date.now()
let now = realNow - 365 * DAY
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
type Who = ReturnType<typeof as>
const signIn = async (email: string) => as((await http('POST', '/auth/login', { email, password: PASSWORD })).token)
const sweep = () => app.get(SweepService).run()
const date = (at: number) => new Date(at).toISOString().slice(0, 10)
const later = (n: number, hour = 9) => { const d = new Date(now + n * DAY); d.setUTCHours(hour, 0, 0, 0); return d.toISOString() }
/** The same every run, so that screenshots and tests see the same business. */
let seed = 20260101
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!
const chance = (p: number) => random() < p

/** A simple picture for a product, drawn here so that no outside image is used. */
function picture(hue: [number, number, number], shape: number) {
  const w = 640, h = 400, rows = Buffer.alloc(h * (1 + w * 3))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const fade = 1 - (x / w + y / h) / 4
    let lift = 0
    for (let i = 0; i < 4; i++) {
      const cx = 110 + i * 140, height = 90 + ((i * 7 + shape * 5) % 11) * 18
      if (shape % 3 === 0 && Math.abs(x - cx) < 45 && y > 330 - height && y < 330) lift = 0.75
      if (shape % 3 === 1 && (x - cx) ** 2 + (y - 200 - ((i + shape) % 2 ? 50 : -50)) ** 2 < 55 ** 2) lift = 0.6 + i * 0.08
      if (shape % 3 === 2 && Math.abs(x - cx) + Math.abs(y - 200 - (i % 2) * 40) < 80) lift = 0.55 + i * 0.1
    }
    for (let c = 0; c < 3; c++) rows[y * (1 + w * 3) + 1 + x * 3 + c] = Math.round(hue[c]! * fade * (1 - lift) + 255 * lift)
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2
  return { label: 'Product picture', mime: 'image/png', data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]).toString('base64') }
}

try {
  if (!(await db.system((tx) => tx.row(`SELECT 1 FROM core.users WHERE email = 'rafi@demo.test'`)))) throw new Error('Load the small demo set first: pnpm db:seed')
  if (await db.system((tx) => tx.row(`SELECT 1 FROM core.users WHERE email = 'tania@demo.test'`))) throw new Error('The showcase data is already there. Run "pnpm db:reset" first.')
  const desk = await signIn('desk@demo.test')
  // The first demo accounts have been with the programme for the whole year.
  await db.system((tx) => tx.rows(`UPDATE core.organizations SET created_at = $1 WHERE kind <> 'customer'`, [new Date(now - 20 * DAY)]))

  // ---------- Where products come from ----------
  const supplier = async (name: string, country: string, contactName: string, more: object = {}): Promise<string> =>
    (await desk('POST', '/desk/suppliers', { name, country, contactName, contactEmail: `${contactName.split(' ')[0]!.toLowerCase()}@${name.split(' ')[0]!.toLowerCase()}.example`, paymentTerms: 'Paid monthly', contractUntil: date(realNow + 300 * DAY), ...more })).id
  const delta = await supplier('Deltaworks Software Ltd.', 'BD', 'Nasrin Sultana')
  const meridian = await supplier('Meridian Devices', 'SG', 'Kelvin Teo')
  const jute = await supplier('Sonali Fibre Packaging', 'BD', 'Abdul Karim')
  const orchard = await supplier('Orchard Learning', 'GB', 'Hannah Price', { paymentTerms: 'Paid on delivery of each course' })
  const harbour = await supplier('Bayline Services', 'BD', 'Rumana Haque')

  const { categories } = await desk('GET', '/desk/products')
  const category = (name: string) => categories.find((c: Json) => c.name === name).id
  const pct = (key: string, rate: number, ...triggers: string[]) => ({ key, kind: 'percent', rateBps: rate * 100, triggers })

  interface Product { id: string; slug: string; name: string; currency: 'BDT' | 'USD'; price: number; workflow: string; monthly: boolean; course: string; goods: boolean }
  const products: Product[] = []
  type Spec = {
    supplierId: string; category: string; name: string; summary: string; description: string; currency: 'BDT' | 'USD'; price: number; cost: number
    billing: 'monthly' | 'annual' | 'one_time'; workflow: string; type: string; industries: string[]; problems: string; features: string[]; steps: string[]; hue: [number, number, number]
  }
  const specs: Spec[] = [
    { supplierId: delta, category: 'Business software', name: 'ShopCounter POS', summary: 'Sales counter, stock and daily closing for shops', description: 'A point of sale for shops and small chains. Works when the internet is down and sends the figures when it returns.', currency: 'BDT', price: 3500, cost: 2100, billing: 'monthly', workflow: 'subscription', type: 'saas', industries: ['Retail', 'Hospitality'], problems: 'The till, the stock book and the accounts never agree.', features: ['Barcode sales', 'Stock at each branch', 'Daily closing report', 'Works offline'], steps: ['Load the price list', 'Set up the counters', 'Train cashiers'], hue: [37, 99, 235] },
    { supplierId: delta, category: 'Business software', name: 'ClinicBook', summary: 'Appointments, patient files and billing for clinics', description: 'Appointment book, patient records and bills for clinics with up to twenty doctors.', currency: 'BDT', price: 8000, cost: 5000, billing: 'monthly', workflow: 'subscription', type: 'saas', industries: ['Healthcare'], problems: 'Paper serial lists cause long waits and lost files.', features: ['Online appointments', 'Patient history', 'Bills and receipts', 'SMS-ready reminders'], steps: ['Add doctors and hours', 'Import patient list'], hue: [13, 148, 136] },
    { supplierId: meridian, category: 'Machinery and equipment', name: 'ScanPoint Handheld', summary: 'Rugged barcode handheld for warehouses', description: 'A handheld scanner with a two-metre drop rating and a full-shift battery.', currency: 'USD', price: 420, cost: 310, billing: 'one_time', workflow: 'goods', type: 'hardware', industries: ['Logistics', 'Manufacturing', 'Retail'], problems: 'Stock counts are typed by hand and full of mistakes.', features: ['1D and 2D scanning', 'Twelve-hour battery', 'Charging cradle'], steps: ['Confirm quantity', 'Ship and configure'], hue: [82, 82, 91] },
    { supplierId: meridian, category: 'Machinery and equipment', name: 'AttendPro Terminal', summary: 'Fingerprint and card attendance terminal', description: 'A wall terminal that records arrival and leaving, and sends them to your HR system.', currency: 'BDT', price: 14500, cost: 10500, billing: 'one_time', workflow: 'goods', type: 'hardware', industries: ['Manufacturing', 'Textiles'], problems: 'Registers are signed for friends and checked by hand.', features: ['Fingerprint and card', 'Battery backup', 'Works with People Desk'], steps: ['Site check', 'Install and enrol staff'], hue: [124, 58, 237] },
    { supplierId: jute, category: 'Consumer and packaged goods', name: 'EcoCarry Jute Bags', summary: 'Printed jute and cotton bags for retailers', description: 'Printed carry bags from natural fibre. Minimum order 500 pieces, four weeks to make.', currency: 'BDT', price: 120, cost: 88, billing: 'one_time', workflow: 'goods', type: 'goods', industries: ['Retail'], problems: 'Plastic bag rules leave shops without a good replacement.', features: ['Your logo in two colours', 'Three sizes', 'Sample in one week'], steps: ['Approve the sample', 'Produce', 'Deliver'], hue: [161, 98, 7] },
    { supplierId: orchard, category: 'Training and education', name: 'Sales Skills Workshop', summary: 'Two days of practical selling for front-line teams', description: 'A two-day workshop with role play, followed by a check after thirty days.', currency: 'USD', price: 950, cost: 620, billing: 'one_time', workflow: 'project', type: 'training', industries: ['Retail', 'Hospitality', 'Manufacturing'], problems: 'New sales staff learn by losing customers.', features: ['Up to 20 people', 'Role play', 'Thirty-day follow-up'], steps: ['Agree the dates', 'Run the workshop', 'Follow up'], hue: [190, 24, 93] },
    { supplierId: harbour, category: 'Professional services', name: 'Payroll Care', summary: 'We prepare your monthly payroll and tax sheets', description: 'A managed service: send the attendance, receive payslips, the bank file and the tax sheets.', currency: 'BDT', price: 25000, cost: 17000, billing: 'monthly', workflow: 'subscription', type: 'service', industries: ['Manufacturing', 'Textiles', 'Hospitality'], problems: 'Payroll takes a week and one person knows how to do it.', features: ['Payslips', 'Bank transfer file', 'Tax and provident fund sheets'], steps: ['Collect staff data', 'Run a trial month'], hue: [5, 150, 105] },
    { supplierId: harbour, category: 'Marketing and creative', name: 'Online Shop Launch', summary: 'A working online shop in three weeks', description: 'Design, product upload, payment setup and training for a first online shop.', currency: 'BDT', price: 85000, cost: 55000, billing: 'one_time', workflow: 'project', type: 'service', industries: ['Retail'], problems: 'Orders arrive by phone and messages and get lost.', features: ['Shop design', '100 products loaded', 'Payment setup', 'One month of support'], steps: ['Agree the scope', 'Build', 'Launch'], hue: [234, 88, 12] },
  ]
  for (const s of specs) {
    const { id } = await desk('POST', '/desk/products', {
      supply: { supplierId: s.supplierId, whiteLabelAllowed: true, categoryId: category(s.category), billing: s.billing, currency: s.currency, pricingModel: 'net', netPrice: String(s.cost) },
      // Equipment and packaged goods must name who makes them.
      brandMode: ['Machinery and equipment', 'Consumer and packaged goods'].includes(s.category) ? 'supplier' : 'platform', salesControl: 'shared', name: s.name, summary: s.summary, description: s.description, workflow: s.workflow, price: String(s.price),
      commission: s.billing === 'one_time' ? [pct('Sale', s.currency === 'BDT' ? 10 : 8, 'first_sale', 'upsell')] : [pct('First payment', 15, 'first_sale'), pct('While they pay', 8, 'recurring', 'renewal', 'upsell')],
    })
    await desk('POST', `/desk/products/${id}/publish`, { filesRebranded: true, metadataRemoved: true, neutralDemoAddress: true, noCompanyLinks: true })
    await desk('PUT', `/desk/products/${id}`, { productType: s.type, industries: s.industries, segments: ['Small business', 'Mid-size companies'], countries: ['BD', 'AE', 'SG', 'IN', 'MY'], problems: s.problems, features: s.features, requirements: 'One person to answer questions during setup.', support: 'Phone and chat, Saturday to Thursday.', onboarding: s.steps, recruitment: 'approval', maxDiscountBps: 1000, allowCompeting: true, allowSubPartners: true, attribution: 'lead_owner' })
    await desk('PUT', `/desk/products/${id}/image`, picture(s.hue, products.length))
    for (const [kind, title, body] of [
      ['overview', `${s.name} on one page`, `${s.summary}. ${s.description}`],
      ['faq', 'How soon can a customer start?', `Usually within three weeks. Steps: ${s.steps.join(', ').toLowerCase()}.`],
      ['objection', 'We already manage with what we have', `Ask what it costs them when this happens: ${s.problems.toLowerCase()} Put a number on one bad week.`],
      ['script', 'First call', `Ask who does this work today, how long it takes and what went wrong last month.`],
    ]) await desk('POST', `/desk/products/${id}/content`, { kind, title, body })
    const { id: course } = await desk('POST', '/desk/courses', { productId: id, title: `Selling ${s.name}`, summary: 'Who needs it, what to ask and what not to promise', passBps: 6000, validMonths: 24,
      lessons: [{ title: 'Who needs it', body: `${s.industries.join(', ')}. The sign to look for: ${s.problems}` }, { title: 'What it does', body: s.features.join('. ') + '.' }, { title: 'What not to promise', body: 'No dates or discounts that the written quote does not show.' }],
      questions: [{ prompt: `What problem does ${s.name} solve?`, options: ['None in particular', s.problems, 'Company registration'], answer: 1 }, { prompt: 'Which promise is safe to make?', options: ['Any discount they ask for', 'What the written quote shows', 'Free changes for life'], answer: 1 }] })
    await desk('POST', `/desk/courses/${course}/status`, { status: 'published' })
    const slug = (await db.system((tx) => tx.row(`SELECT slug FROM core.products WHERE id = $1`, [id])))!.slug as string
    products.push({ id, slug, name: s.name, currency: s.currency, price: s.price, workflow: s.workflow, monthly: s.billing === 'monthly', course, goods: s.workflow === 'goods' })
  }
  // Pictures for the four products of the small set too.
  for (const [i, p] of (await db.system((tx) => tx.rows(`SELECT id FROM core.products WHERE image_file_id IS NULL ORDER BY name`))).entries()) await desk('PUT', `/desk/products/${p.id}/image`, picture(([[67, 56, 202], [2, 132, 199], [180, 83, 9], [15, 118, 110]] as const)[i % 4] as [number, number, number], i + 2))

  // ---------- Partners ----------
  interface Partner { who: Who; id: string; name: string; email: string; sells: Product[]; team: Who[] }
  const register = async (name: string, email: string, orgName: string, country: string, more: object): Promise<{ who: Who; id: string }> => {
    const { token } = await http('POST', '/auth/register', { orgName, country, name, email, password: PASSWORD, acceptTerms: true, ...more })
    const org = (await desk('GET', '/desk/approvals')).organizations.find((o: Json) => o.email === email)
    return { who: as(token), id: org.id }
  }
  const sells = async (p: Partner, product: Product) => {
    await p.who('POST', `/partner/products/${product.id}/apply`, { agreementVersion: 1, pitch: `Our customers ask for ${product.name}.` })
    const waiting = (await desk('GET', '/desk/approvals')).partnerships.find((x: Json) => x.status === 'applied')
    await desk('POST', `/desk/partnerships/${waiting.id}/decision`, { status: 'approved' })
    for (const lesson of [0, 1, 2]) await p.who('POST', `/partner/courses/${product.course}/lessons`, { lesson })
    await p.who('POST', `/partner/courses/${product.course}/test`, { answers: [1, 1] })
    await p.who('POST', '/partner/commitments', { productId: product.id, name: p.name, accept: true })
    p.sells.push(product)
  }
  const verifyEmails = () => db.system((tx) => tx.rows(`UPDATE core.users SET email_verified_at = $1 WHERE email_verified_at IS NULL`, [new Date(now)]))

  const people: Array<[name: string, email: string, org: string, country: string, kind: 'individual' | 'organization', partnerType: string, industries: string[], about: string]> = [
    ['Tania Rahman', 'tania', 'Northbridge Solutions', 'BD', 'organization', 'agency', ['Retail', 'Hospitality'], 'We equip shops and restaurants in Dhaka and Chattogram.'],
    ['Imran Chowdhury', 'imran', 'Chowdhury Tech Traders', 'BD', 'organization', 'reseller', ['Manufacturing', 'Textiles'], 'Hardware and software for factories.'],
    ['Farzana Akter', 'farzana', 'Farzana Akter', 'BD', 'individual', 'consultant', ['Healthcare'], 'I help clinics get organised.'],
    ['Sajid Hasan', 'sajid', 'Sylhet Business Hub', 'BD', 'organization', 'agency', ['Retail'], 'Local partner for shops in Sylhet.'],
    ['Mahmudul Islam', 'mahmud', 'Mahmudul Islam', 'BD', 'individual', 'individual', ['Textiles'], 'Twelve years in garment production.'],
    ['Nusrat Jahan', 'nusrat', 'BrightDesk Advisory', 'BD', 'organization', 'consultant', ['Manufacturing', 'Hospitality'], 'Payroll and HR advice.'],
    ['Arif Mahmud', 'arif', 'Arif Mahmud', 'BD', 'individual', 'individual', ['Logistics'], 'Former transport manager.'],
    ['Rezaul Karim', 'rezaul', 'Karim & Sons Distribution', 'BD', 'organization', 'distributor', ['Retail'], 'Packaging and shop supplies across 30 districts.'],
    ['Sharmin Sultana', 'sharmin', 'Sharmin Sultana', 'BD', 'individual', 'individual', ['Retail'], 'I support women who run online shops.'],
    ['Daniel Tan', 'daniel', 'Straits Commerce Co', 'SG', 'organization', 'reseller', ['Retail', 'Logistics'], 'Retail technology in Singapore and Malaysia.'],
    ['Aina Yusof', 'aina', 'Aina Yusof', 'MY', 'individual', 'consultant', ['Hospitality'], 'Cafe and hotel operations advisor.'],
    ['Vikram Sen', 'vikram', 'Sen Consulting', 'IN', 'organization', 'consultant', ['Manufacturing'], 'Plant efficiency consulting.'],
    ['Omar Farouk', 'omarf', 'Gulf Link Partners', 'AE', 'organization', 'agency', ['Logistics', 'Retail'], 'Introductions across the Gulf.'],
    ['Jahid Alam', 'jahid', 'Jahid Alam', 'BD', 'individual', 'individual', ['Hospitality'], 'I know the restaurant owners of Cox\'s Bazar.'],
    ['Moumita Das', 'moumita', 'Das Digital Studio', 'BD', 'organization', 'agency', ['Retail'], 'Design and online selling.'],
    ['Kamrul Ahsan', 'kamrul', 'Ahsan Industrial Supply', 'BD', 'organization', 'distributor', ['Manufacturing', 'Textiles'], 'Industrial supplier in Narayanganj.'],
    ['Lina Perera', 'lina', 'Lina Perera', 'LK', 'individual', 'consultant', ['Healthcare'], 'Clinic management consultant.'],
    ['Shakil Ahmed', 'shakil', 'Rajshahi Systems', 'BD', 'organization', 'reseller', ['Retail', 'Healthcare'], 'IT services in the north.'],
    ['Priyanka Roy', 'priyanka', 'Priyanka Roy', 'IN', 'individual', 'individual', ['Retail'], 'Independent sales advisor.'],
    ['Hasib Khan', 'hasib', 'Khulna Trade Network', 'BD', 'organization', 'agency', ['Manufacturing'], 'Factories in the south-west.'],
    // Waiting for the desk to approve them.
    ['Ruksana Begum', 'ruksana', 'Begum Ventures', 'BD', 'organization', 'agency', ['Retail'], 'New to the programme.'],
    ['Peter Lim', 'peter', 'Peter Lim', 'SG', 'individual', 'individual', ['Logistics'], 'Applying to sell Route Planner.'],
  ]
  const partners: Partner[] = []
  for (const [i, [name, handle, org, country, accountType, partnerType, industries, about]] of people.entries()) {
    now = realNow - (360 - i * 12) * DAY
    const email = `${handle}@demo.test`
    const made = await register(name, email, org, country, { accountType, partnerType, industries, about })
    if (i >= 20) continue
    await desk('POST', `/desk/organizations/${made.id}/approve`)
    await verifyEmails()
    const p: Partner = { ...made, name, email, sells: [], team: [] }
    await p.who('PUT', '/account', { partnerType, about, industries, segments: ['Small business'], coverage: [country], publicProfile: true })
    if (i % 7 !== 6) {
      await p.who('POST', '/account/payout-accounts', i % 3 === 0 ? { method: 'mobile_wallet', holder: name, institution: 'bKash', country, accountNumber: `017000${String(10000 + i)}` } : { method: 'bank', holder: org, institution: pick(['City Bank', 'BRAC Bank', 'Harbour Bank']), country, accountNumber: `00055${String(100000 + i * 37)}` })
      const [account] = (await desk('GET', `/desk/organizations/${p.id}`)).payoutAccounts
      if (i % 9 !== 8) await desk('POST', `/desk/payout-accounts/${account.id}/decision`, { status: 'verified' })
    }
    for (let k = 0; k < 2 + (i % 2); k++) {
      const product = products[(i * 3 + k * 5 + (i > 7 ? k : 0)) % products.length]!
      if (!p.sells.includes(product)) await sells(p, product)
    }
    partners.push(p)
  }

  // The three demo partners sell the new products too, so their own screens have a year behind them.
  now = realNow - 350 * DAY
  for (const [email, name, chosen] of [['rafi@demo.test', 'Rafi Ahmed', [0, 3, 6]], ['lumen@demo.test', 'Priya Nair', [0, 2, 4, 7]], ['mira@demo.test', 'Mira Das', [4, 5]]] as const) {
    const who = await signIn(email)
    const me = (await who('GET', '/auth/me')) as Json
    const p: Partner = { who, id: me.orgId ?? me.org?.id, name, email, sells: [], team: [] }
    for (const n of chosen) await sells(p, products[n]!)
    partners.push(p)
  }

  // Organizations with people in different roles.
  const invite = async (p: Partner, name: string, handle: string, role: string) => {
    const { link } = await p.who('POST', '/account/team/invites', { email: `${handle}@demo.test`, role })
    const { token } = await http('POST', `/auth/invites/${link.split('/').pop()}`, { name, password: PASSWORD })
    p.team.push(as(token))
  }
  const byEmail = (handle: string) => partners.find((p) => p.email === `${handle}@demo.test`)!
  now = realNow - 200 * DAY
  const northbridge = byEmail('tania')
  // Larger teams are on the paid plan.
  const teamPlan = (await db.system((tx) => tx.row(`SELECT id FROM core.plans WHERE kind = 'partner' AND name = 'Team'`)))!.id
  for (const p of [northbridge, byEmail('lumen')]) await desk('PUT', `/desk/organizations/${p.id}/terms`, { planId: teamPlan, withholdingBps: 0 })
  await northbridge.who('POST', '/account/teams', { name: 'Dhaka sales', kind: 'branch' })
  await northbridge.who('POST', '/account/teams', { name: 'Chattogram sales', kind: 'branch' })
  for (const [name, handle, role] of [['Sabbir Hossain', 'sabbir', 'leader'], ['Maria Gomes', 'maria', 'member'], ['Tanvir Alam', 'tanvir', 'member'], ['Sumaiya Noor', 'sumaiya', 'finance'], ['Rakib Uddin', 'rakib', 'viewer']] as const) await invite(northbridge, name, handle, role)
  for (const [name, handle, role] of [['Jenny Koh', 'jenny', 'member'], ['Arjun Pillai', 'arjun', 'leader']] as const) await invite(byEmail('lumen'), name, handle, role)
  await invite(byEmail('imran'), 'Mitu Saha', 'mitu', 'member')
  await verifyEmails()

  // ---------- A year of selling ----------
  const first = ['Shapla', 'Meghna', 'Padma', 'Jamuna', 'Surma', 'Karnaphuli', 'Titas', 'Madhumati', 'Green Delta', 'Blue Lagoon', 'Golden Leaf', 'Silver Line', 'Orchid', 'Banyan', 'Lotus Bay', 'Coral', 'Monsoon', 'Riverside', 'Hilltop', 'Sunrise', 'Palm Court', 'North Star', 'Harvest', 'Kingfisher', 'Magnolia']
  const second: Record<string, string> = { Retail: 'Mart', Hospitality: 'Kitchen', Manufacturing: 'Industries', Textiles: 'Apparels', Logistics: 'Cargo', Healthcare: 'Clinic' }
  const persons = ['Kamal Hossain', 'Nadira Islam', 'Selim Reza', 'Ayesha Siddiqua', 'Babul Mia', 'Fahmida Haque', 'Ripon Das', 'Shamima Nasrin', 'Wei Chen', 'Nurul Amin', 'Sadia Afrin', 'John Mathew', 'Lubna Karim', 'Asif Iqbal', 'Mei Ling']
  const cities: Record<string, string> = { BD: 'Dhaka', SG: 'Singapore', MY: 'Penang', IN: 'Kolkata', AE: 'Dubai', LK: 'Colombo', NG: 'Lagos' }
  interface Deal { id: string; partner: Partner; product: Product; company: string; contact: string; email: string; born: number; fate: 'win' | 'lose' | 'open'; stage: number; token?: string; orderId?: string; late?: boolean }
  const deals: Deal[] = []
  let companyNo = 0
  const company = (industry: string) => {
    const n = companyNo++
    const name = `${first[n % first.length]} ${second[industry] ?? 'Traders'}${n >= first.length ? ` ${['Plus', 'House', 'Group', 'BD', 'Point', 'Centre'][Math.floor(n / first.length) % 6]}` : ''}`
    return { name, domain: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}.example` }
  }
  const payAll = async (token: string) => { for (const i of (await http('GET', `/pay/${token}`)).invoices) if (i.status === 'open') await http('POST', `/pay/${token}/invoices/${i.id}`) }
  const STAGES: Record<string, Array<[string, Record<string, string>]>> = {
    subscription: [['qualified', { need: 'Budget agreed by the owner' }], ['demo_done', { demoDate: '', outcome: 'Wants a written price' }], ['proposal', {}], ['negotiation', {}]],
    project: [['scoped', { scope: 'Scope written down and agreed' }], ['proposal', {}], ['negotiation', {}]],
    goods: [['specified', { spec: 'Quantity and specification confirmed' }], ['quoted', {}]],
  }
  const advance = async (d: Deal, steps: number) => {
    const path = STAGES[d.product.workflow]!
    while (d.stage < Math.min(steps, path.length)) {
      const [to, evidence] = path[d.stage]!
      await d.partner.who('POST', `/partner/deals/${d.id}/activities`, { kind: pick(['call', 'meeting', 'whatsapp', 'visit', 'email']), summary: pick(['Talked through the current process.', 'Met the owner and the accountant.', 'Sent answers to their questions.', 'They asked about setup time.', 'Compared with what they use now.']), nextStep: pick(['Follow up on Sunday', 'Share a price', 'Arrange a demonstration', 'Wait for the owner']) })
      // Only the desk moves a deal past some stages, such as a finished demonstration.
      const body = { to, evidence: { ...evidence, ...(to === 'demo_done' && { demoDate: date(now) }) } }
      if (to === 'demo_done') await desk('POST', `/desk/deals/${d.id}/stage`, body)
      else await d.partner.who('POST', `/partner/deals/${d.id}/stage`, body)
      d.stage++
    }
  }

  let leads = 0, phone = 0
  for (let month = 0; month < 12; month++) {
    now = realNow - (355 - month * 30) * DAY
    const active = partners.filter((p, i) => p.sells.length && (i >= partners.length - 3 || i <= month * 2 + 3))
    const count = 8 + Math.min(month, 8)
    for (let n = 0; n < count && leads < 150; n++) {
      // The demo partners get at least one new lead each month.
      const partner = n < 3 ? partners[partners.length - 1 - n]! : active[(month * 5 + n) % active.length]!
      const product = partner.sells[(month + n) % partner.sells.length]!
      const spec = specs[products.indexOf(product)]!
      const industry = pick(spec.industries)
      const { name, domain } = company(industry)
      const contact = persons[(companyNo * 7) % persons.length]!
      // Taka prices are for customers in Bangladesh, dollar prices for customers elsewhere.
      const country = product.currency === 'BDT' ? 'BD' : pick(['SG', 'MY', 'IN', 'AE'])
      const quantity = product.name === 'EcoCarry Jute Bags' ? 1000 : product.name === 'ScanPoint Handheld' ? 6 : product.name === 'AttendPro Terminal' ? 3 : 1
      const email = `${contact.split(' ')[0]!.toLowerCase()}@${domain}`
      const made = await partner.who('POST', '/partner/leads', { productId: product.id, companyName: name, country, website: domain, contactName: contact, contactEmail: email, contactPhone: `+880 1700 ${String(200000 + phone++)}`, requirement: `${spec.problems} Based in ${cities[country]}.`, expectedValue: String(product.price * quantity * (product.monthly ? 12 : 1)), consent: true, industry, companySize: `${pick([8, 15, 30, 60, 120, 250])} people`, origin: pick(['Client introduction', 'Trade fair', 'Cold call', 'Social media', 'Walk-in']), channels: ['email', 'phone'] })
      leads++
      // Sometimes a second partner brings the same company: the desk sorts it out.
      if (n === 5 && month % 3 === 1) {
        const other = active.find((p) => p !== partner && p.sells.includes(product))
        if (other) { await other.who('POST', '/partner/leads', { productId: product.id, companyName: `${name} Ltd`, country, website: `www.${domain}`, contactName: contact, contactEmail: email, requirement: 'Same enquiry from another side.', consent: true }); leads++ }
      }
      const recent = month === 11
      if (recent && n % 3 === 0) continue // waiting for the desk's decision
      if (n === 7) { await desk('POST', `/desk/leads/${made.id}/decision`, { decision: 'rejected', partnerMessage: 'This company is already talking to us directly.' }); continue }
      if (n === 8 && month % 2 === 0) { await desk('POST', `/desk/leads/${made.id}/decision`, { decision: 'info_requested', partnerMessage: 'Who decides the purchase, and by when?' }); continue }
      // A name close to another customer's is flagged; the desk checks it and lets the first one through.
      const accept = () => desk('POST', `/desk/leads/${made.id}/decision`, { decision: 'accepted' })
      const dealId = (await accept().catch(async (e: Error) => {
        if (!e.message.includes('duplicate')) throw e
        await desk('POST', `/desk/leads/${made.id}/clear-conflict`, { reason: 'Checked: this partner was first' })
        return accept()
      })).dealId as string
      const roll = random()
      const deal: Deal = { id: dealId, partner, product, company: name, contact, email, born: month, stage: 0, fate: month >= 10 ? 'open' : roll < 0.56 ? 'win' : roll < 0.82 ? 'lose' : 'open' }
      deals.push(deal)
    }

    // Move older work along.
    now += 9 * DAY
    for (const d of deals.filter((x) => x.fate !== 'open' && !x.orderId && x.born === month - 1)) {
      await advance(d, d.fate === 'win' ? 4 : 1 + Math.floor(random() * 2))
      if (d.fate === 'lose') { await d.partner.who('POST', `/partner/deals/${d.id}/stage`, { to: 'lost', evidence: { reason: pick(['Price too high for now', 'Chose a competitor', 'Project postponed to next year', 'Owner stopped replying']) } }); d.orderId = 'lost'; continue }
      const quantity = d.product.name === 'EcoCarry Jute Bags' ? 500 + 100 * Math.floor(random() * 15) : d.product.name === 'ScanPoint Handheld' ? 2 + Math.floor(random() * 10) : d.product.name === 'AttendPro Terminal' ? 1 + Math.floor(random() * 5) : 1
      const order = await desk('POST', `/desk/deals/${d.id}/win`, { quantity, taxBps: d.product.currency === 'BDT' ? 1500 : 900 })
      d.orderId = order.orderId; d.token = order.customerToken
      // A few customers are late paying.
      d.late = month >= 9 && random() < 0.25
      if (!d.late) await payAll(order.customerToken)
    }
    // Deals that stay open sit at different stages.
    for (const [i, d] of deals.filter((x) => x.fate === 'open' && x.born === month).entries()) await advance(d, i % 4)

    now += 12 * DAY
    await sweep()
    for (const d of deals.filter((x) => x.token && !x.late && x.born === month - 1)) {
      await desk('POST', `/desk/orders/${d.orderId}/delivered`, { note: 'Handed over and working' })
      if (chance(0.6)) {
        const page = /\/c\/([\w-]+)/.exec((await db.system((tx) => tx.row(`SELECT body FROM core.outbox WHERE recipient = $1 AND body LIKE '%/c/%' ORDER BY created_at DESC LIMIT 1`, [d.email])))?.body as string ?? '')?.[1]
        if (page) {
          const stars = pick([5, 5, 4, 4, 4, 3])
          await http('POST', `/portal/${page}/orders/${d.orderId}/rating`, { stars, comment: stars > 3 ? pick(['Set up quickly and the staff like it.', 'Good help from the team.', 'Does what was promised.']) : 'Works, but the setup took longer than we hoped.' })
          if (chance(0.5)) await http('POST', `/portal/${page}/orders/${d.orderId}/recommend`, { score: stars * 2 - (chance(0.5) ? 1 : 0), comment: 'Would tell a friend.' })
          if (chance(0.15)) await http('POST', `/portal/${page}/tickets`, { kind: 'support', subject: pick(['A user cannot sign in', 'Please add a second branch', 'Question about our last invoice']), body: 'Can someone call us this week?', priority: 'normal', orderId: d.orderId })
        }
      }
    }
    // Monthly bills, then the partners are paid.
    for (const d of deals.filter((x) => x.token && !x.late && x.product.monthly && x.born < month)) if (chance(0.95)) await payAll(d.token!)
    now += 8 * DAY
    await sweep()
    await desk('POST', '/desk/payouts', {})
    for (const p of (await desk('GET', '/desk/money')).payouts) if (p.status === 'processing') await desk('POST', `/desk/payouts/${p.id}/settle`, chance(0.97) ? { status: 'paid', bankReference: `TRF-${p.ref}` } : { status: 'failed', note: 'The bank rejected the account number' })
  }

  // ---------- Everything around the selling ----------
  now = realNow - 2 * DAY
  for (const [title, body, audience, from, to] of [
    ['Eid holiday support hours', 'The desk is closed for three days. Urgent support requests are still answered the same day.', 'all', -2, 20],
    ['Higher commission on ShopCounter this quarter', 'See the campaign page for the dates and terms.', 'all', -2, 45],
    ['Add a finance contact', 'Organizations can now give one person the money screens only.', 'organization', -2, 30],
  ] as const) await desk('POST', '/desk/announcements', { title, body, audience, startsOn: date(now + from * DAY), endsOn: date(now + to * DAY) })
  const campaign = (productId: string, title: string, terms: string, startsOn: string, endsOn: string, more: object = {}) => desk('POST', '/desk/campaigns', { productId, title, terms, startsOn, endsOn, ...more })
  await campaign(products[0]!.id, 'Winter shop upgrade', 'A higher rate on every new shop signed during the campaign.', date(now - 20 * DAY), date(now + 45 * DAY), { rateBps: 2000, targetKind: 'wins', targetCount: 3 })
  await campaign(products[3]!.id, 'Factory attendance drive', 'Sell five terminals and we add a free site visit for your customer.', date(now - 10 * DAY), date(now + 60 * DAY), { targetKind: 'leads', targetCount: 5 })
  await campaign(products[7]!.id, 'Launch your shop before Eid', 'Places are limited so that every shop is ready in time.', date(now + 15 * DAY), date(now + 75 * DAY), { needsApproval: true, maxPartners: 10 })
  // The standard answers come with the platform. These are the questions people ask each other.

  // Support requests and tasks from partners, in different states.
  for (const [i, p] of partners.slice(0, 8).entries()) {
    await p.who('POST', '/account/tickets', { kind: (['support', 'co_marketing', 'commission_dispute', 'support', 'complaint', 'other', 'support', 'co_marketing'] as const)[i], subject: ['Price for 40 counters', 'A leaflet with our name', 'A payment I expected is missing', 'Customer needs training in Bangla', 'A slow reply to my lead', 'Change our trading name', 'Demo login stopped working', 'Stand at a district fair'][i], body: 'Please advise. The customer is waiting.', priority: i % 4 === 0 ? 'high' : 'normal' })
    await p.who('POST', '/account/tasks', { title: pick(['Call back the owner', 'Send the price sheet', 'Visit the factory', 'Prepare the demonstration']), priority: i % 3 === 0 ? 'high' : 'normal', dueAt: later(1 + i) })
  }
  const open = (await desk('GET', '/desk/tickets')) as Json
  const tickets: Json[] = open.tickets ?? open.items ?? open
  for (const [i, t] of tickets.slice(0, 14).entries()) {
    if (i % 3 === 0) continue
    await desk('POST', `/desk/tickets/${t.id}/messages`, { body: 'Thank you. We are looking into it and will answer by tomorrow.' })
    if (i % 3 === 2) await desk('POST', `/desk/tickets/${t.id}/resolve`, { resolution: 'Sorted and confirmed.' }).catch(() => desk('POST', `/desk/tickets/${t.id}/resolve`, { note: 'Sorted and confirmed.' }))
  }
  // Questions people ask each other. One with a phone number waits for the team.
  const talk = async (ask: (typeof partners)[number]['who'], title: string, body: string, replies: Array<[(typeof partners)[number]['who'], string]>, solved = -1) => {
    const { id } = await ask('POST', '/community', { title, body })
    const made: string[] = []
    for (const [who, text] of replies) made.push((await who('POST', `/community/${id}/answers`, { body: text })).id)
    if (solved >= 0) await ask('POST', `/community/${id}/accept`, { answerId: made[solved] })
  }
  const [a, b, c, d] = partners.filter((p) => !['ruksana', 'peter'].some((n) => p.email.startsWith(n))).map((p) => p.who) as [(typeof partners)[number]['who'], (typeof partners)[number]['who'], (typeof partners)[number]['who'], (typeof partners)[number]['who']]
  await talk(a, 'How do you open a conversation with a shop owner?', 'My first visits often end in two minutes. What works for you?', [[b, 'I ask how they close their cash at night. It usually takes them a while, and that is the opening.'], [c, 'Go after lunch, when the shop is quiet.']], 0)
  await talk(b, 'Is a demonstration worth it for small cafés?', 'It takes me half a day with travel.', [[d, 'Yes if the owner is there. Book it through the deal so the team can confirm the time.'], [desk, 'You can also request an online demonstration from the deal.']], 1)
  await talk(c, 'Which products sell best to clinics?', 'I know a few clinic managers and want to start with the right one.', [[a, 'ClinicBook first, then attendance once they trust you.']])
  await talk(d, 'Can two of us visit the same customer?', 'A colleague and I both know the owner. Call me on 01712 345678 if easier.', [])
  // Referral links that people have opened, and a few public enquiries.
  for (const [i, p] of partners.slice(0, 12).entries()) {
    const product = p.sells[0]!
    const { code } = await p.who('POST', '/partner/links', { productId: product.id, campaign: pick(['Facebook page', 'WhatsApp group', 'Trade fair QR', 'Email signature']), headline: `${product.name}, explained simply` })
    for (let v = 0; v < 3 + ((i * 5) % 11); v++) await http('GET', `/public/links/${code}`)
    if (i % 3 === 0) await http('POST', '/public/enquiries', { product: product.slug, companyName: `${pick(first)} Enterprise ${i}`, country: 'BD', contactName: pick(persons), contactEmail: `owner${i}@enquiry${i}.example`, contactPhone: '+880 1700 000000', message: 'Please tell me the price and how long setup takes.', wantsDemo: true, consent: true })
  }
  // Customers who have their own accounts.
  for (const [i, d] of deals.filter((x) => x.token).slice(-6).entries()) {
    const { token } = await http('POST', '/auth/register', { kind: 'customer', orgName: d.company, country: 'BD', name: d.contact, email: d.email, password: PASSWORD })
    const mine = as(token)
    await verifyEmails()
    for (const p of [products[(i + 1) % 8]!, products[(i + 4) % 8]!]) await mine('POST', `/my/saved/${p.id}`)
    if (i < 3) await mine('POST', '/my/enquiries', { product: products[(i + 1) % 8]!.slug, message: 'Would this suit our second branch?', wantsQuote: true, consent: true })
  }

  // Setup steps of older orders have been ticked off.
  for (const d of deals.filter((x) => x.token && !x.late && x.born < 10)) {
    for (const step of (await desk('GET', `/desk/deals/${d.id}`)).steps) await desk('POST', `/work/steps/${step.id}/done`).catch(() => {})
  }
  // Refunds, demonstrations, quotes and meetings on recent work.
  now = realNow - DAY
  const paid = await db.system((tx) => tx.rows(`SELECT id, currency FROM core.invoices WHERE status = 'paid' AND currency = 'BDT' ORDER BY created_at DESC OFFSET 4 LIMIT 3`))
  for (const [i, invoice] of paid.entries()) await desk('POST', `/desk/invoices/${invoice.id}/refund`, { amount: ['400', '1500', '250'][i], reason: ['One user was billed twice', 'Two days of training were cancelled', 'Goodwill for a late delivery'][i] })
  const working = deals.filter((d) => d.fate === 'open' && d.stage > 0 && !d.orderId).slice(-14)
  for (const [i, d] of working.entries()) {
    await d.partner.who('POST', `/partner/deals/${d.id}/messages`, { body: pick(['The customer asks whether setup can start this month.', 'They want to compare two packages.', 'Can the desk join a short call on Sunday?']) })
    await desk('POST', `/desk/deals/${d.id}/messages`, { body: pick(['Yes. Share two times that suit them.', 'We will send a comparison today.', 'Noted. We have added it to the plan.']) })
    if (i % 2 === 0) {
      const { id } = await d.partner.who('POST', `/work/deals/${d.id}/demos`, { mode: i % 4 === 0 ? 'online' : 'in_person', attendees: `${d.contact} and the accountant`, focus: `How ${d.product.name} fits their daily work`, preferredTimes: 'Sunday or Monday morning' })
      if (i % 6 !== 4) {
        await desk('POST', `/work/demos/${id}/schedule`, { startsAt: later(3 + i, 4 + (i % 4)), minutes: 45, meetingLink: 'https://meet.example/demo' })
        if (i % 4 === 0) await d.partner.who('POST', `/work/demos/${id}/confirm`)
      }
    } else {
      const { id } = await d.partner.who('POST', `/work/deals/${d.id}/quotes`, { quantity: d.product.goods ? 5 : 1, discountBps: i % 5 === 1 ? 2000 : 500, scope: `${d.product.name} for ${d.company}, including setup and training.`, terms: 'Valid for 30 days.' })
      const quote = (await desk('GET', '/desk/quotes')).find((q: Json) => q.id === id)
      if (quote.status !== 'waiting_approval') await d.partner.who('POST', `/work/quotes/${id}/send`)
    }
  }
  // Own customers not yet registered as leads, for the two busiest partners.
  for (const [email, names] of [['rafi@demo.test', ['Shitalakkhya Dyeing', 'Bhaluka Ceramics', 'Tongi Plastics']], ['tania@demo.test', ['Banani Book Cafe', 'Agrabad Home Store', 'Zindabazar Sweets']]] as const) {
    const p = partners.find((x) => x.email === email)!
    for (const [i, name] of names.entries()) {
      const { id } = await p.who('POST', '/partner/prospects', { name, country: 'BD', city: 'Dhaka', industry: 'Retail', requirement: 'Asked to be called after the season.', productId: p.sells[0]!.id })
      await p.who('PUT', `/partner/prospects/${id}/status`, { status: i === 0 ? 'interested' : 'contacted' }).catch(() => {})
    }
  }
  // The organization's own arrangements.
  const lead = northbridge.team[0]!
  await northbridge.who('POST', '/account/incentives', { name: 'Ten referrals this quarter', metric: 'referrals', target: 10, reward: 'A day off and a dinner', startsOn: date(now - 30 * DAY), endsOn: date(now + 60 * DAY) })
  for (const [i, title] of ['Visit the Chattogram branch', 'Update the price sheet', 'Training for new members'].entries()) await lead('POST', '/account/tasks', { title, priority: i === 0 ? 'high' : 'normal', dueAt: later(2 + i * 3) })
  // Social posts made from the desk's designs.
  const template = (await desk('POST', '/desk/marketing/templates', { name: 'Offer of the month', format: 'square', layout: 'statement', colour: '#1a6b43', headline: '{product}', body: '{summary}', caption: '{product}: {summary}', action: 'Ask for a demo' })).id
  for (const p of partners.slice(0, 5)) await p.who('POST', '/partner/marketing/designs', { templateId: template, productId: p.sells[0]!.id, campaign: 'This month' })

  now = realNow
  await sweep()
  // A working desk is nearly up to date. Without this, the year of history leaves months of unanswered work on the home page.
  const recent = (table: string, column: string, where: string, from: number, spread: number) => db.system((tx) => tx.rows(
    `UPDATE ${table} x SET ${column} = $1::timestamptz + (($2::int + r.n % $3::int) * interval '1 day') + interval '1 hour'
       FROM (SELECT id, row_number() OVER (ORDER BY ${column} DESC)::int AS n FROM ${table} WHERE ${where}) r WHERE x.id = r.id AND x.${column} < $1::timestamptz`,
    [new Date(now), from, spread]))
  await recent('core.organizations', 'created_at', `kind = 'partner' AND status = 'pending'`, -1, 1)
  await recent('core.leads', 'submitted_at', `status = 'submitted'`, -1, 1)
  await recent('core.tickets', 'due_at', `status = 'open' AND due_at IS NOT NULL`, -1, 6)
  // Old reminders would have been dealt with as they came: keep the newest few of each kind.
  await db.system((tx) => tx.rows(
    `UPDATE core.tasks k SET status = 'done' FROM (SELECT id, row_number() OVER (PARTITION BY kind ORDER BY due_at DESC, id)::int AS n FROM core.tasks WHERE status = 'open') r
      WHERE k.id = r.id AND r.n > 4`))
  await recent('core.tasks', 'due_at', `status = 'open'`, 0, 8)
  const count = async (sql: string) => Number((await db.system((tx) => tx.row(sql)))!.n)
  console.log(`Showcase data loaded. New sign-ins use "${PASSWORD}", for example tania@demo.test (organization with a team).`)
  console.log(`  products ${await count(`SELECT count(*) AS n FROM core.products`)}, partners ${await count(`SELECT count(*) AS n FROM core.organizations WHERE kind = 'partner'`)}, customers ${await count(`SELECT count(*) AS n FROM core.customers`)}, deals ${await count(`SELECT count(*) AS n FROM core.opportunities`)}, orders ${await count(`SELECT count(*) AS n FROM core.orders`)}, invoices ${await count(`SELECT count(*) AS n FROM core.invoices`)}`)
} finally {
  await app.close()
}
