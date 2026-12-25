import { createHash } from 'node:crypto'
import { databaseUrls, type Database, migrate, recreate } from '@app/db'
import type { INestApplication } from '@nestjs/common'
import { createApp } from '../src/app.ts'
import { TestProvider } from '../src/billing/providers.ts'
import { loadReference } from '../src/reference.ts'
import { Clock, Db } from '../src/shared/core.ts'
import { SweepService } from '../src/sweep.service.ts'

export const HIDDEN = { name: 'Orbit Systems Ltd.', website: 'https://orbitsys.io', brandWords: ['OrbitERP'] }
export const PASSWORD = 'test-password-1'
export type Json = any
export interface Reply { status: number; body: Json; text: string }

export class Harness {
  app!: INestApplication
  db!: Database
  provider!: TestProvider
  now = new Date('2026-01-05T09:00:00Z')
  admin!: Client
  private url = ''
  private n = 0
  private used = false

  async start(database: string): Promise<this> {
    const { admin, app } = databaseUrls(database)
    process.env.DATABASE_URL = app
    process.env.SWEEP = 'off'
    process.env.RATE_LIMITS = 'off'
    await recreate(admin)
    await migrate(admin, app)
    this.app = await createApp()
    this.app.get(Clock).now = () => new Date(this.now)
    await this.app.listen(0, '127.0.0.1')
    this.url = await this.app.getUrl()
    this.db = this.app.get(Db)
    this.provider = this.app.get(TestProvider)
    await loadReference(this.db, { name: 'Desk Admin', email: 'admin@platform.test', password: PASSWORD }, 'Platform')
    this.admin = await this.login('admin@platform.test')
    // Most tests pay without first setting up bank accounts. The payout tests turn this back on.
    await this.admin.ok('PUT', '/desk/settings', { key: 'payout_needs_account', value: 0 })
    return this
  }
  stop() { return this.app.close() }
  advance(days: number) { this.now = new Date(this.now.getTime() + days * 86_400_000) }
  sweep() { return this.app.get(SweepService).run() }

  async call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}): Promise<Reply> {
    const res = await fetch(this.url + path, { method, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
    const text = await res.text()
    return { status: res.status, text, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : undefined }
  }
  async login(email: string) { return new Client(this, (await this.call('POST', '/auth/login', { email, password: PASSWORD })).body.token) }
  async org(kind: 'partner', over: Record<string, unknown> = {}): Promise<Client & { id: string }> {
    const n = ++this.n
    const r = await this.call('POST', '/auth/register', { kind, orgName: `${kind} ${n}`, acceptTerms: true, country: 'US', name: `Person ${n}`, email: `u${n}@${kind}.test`, password: PASSWORD, ...over })
    if (r.status !== 201) throw new Error(r.text)
    const { id } = (await this.db.system((tx) => tx.row(`SELECT org_id AS id FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE u.email = $1`, [over.email ?? `u${n}@${kind}.test`])))!
    await this.admin.ok('POST', `/desk/organizations/${id}/approve`)
    return Object.assign(new Client(this, r.body.token), { id })
  }

  /** A private supplier record. Nobody signs in with it, so everything about it is read through the desk. */
  async supplier(over: Json = {}): Promise<Supplier> {
    const { id } = await this.admin.ok('POST', '/desk/suppliers', { name: `supplier ${++this.n}`, country: 'US', ...over })
    return { id, detail: () => this.admin.ok('GET', `/desk/suppliers/${id}`) }
  }

  /** A supplier with one published product. Defaults to the brief's example: $1,000 a month, $750 net, 10% for life. */
  async product(o: { supplier?: Supplier; offer?: Json; product?: Json; category?: string } = {}) {
    const supplier = o.supplier ?? await this.supplier(this.used ? { ...HIDDEN, name: `${HIDDEN.name} ${this.n}` } : HIDDEN)
    this.used = true
    const offerId = await this.offer(supplier, o.offer, o.category)
    const r = await this.admin.ok('POST', '/desk/products', {
      offerId, name: `Business Suite ${++this.n}`, summary: 'Run finance, stock and sales in one place', description: 'Complete business management for growing companies.', brandMode: 'platform', salesControl: 'shared', workflow: 'subscription', price: '1000',
      commission: [{ key: 'lifetime', kind: 'percent', rateBps: 1000, triggers: ['first_sale', 'recurring'] }], ...o.product,
    })
    await this.admin.ok('POST', `/desk/products/${r.id}/publish`, CHECKLIST)
    return { id: r.id as string, supplier, offerId }
  }
  async offer(supplier: Supplier, over: Json = {}, category = 'software'): Promise<string> {
    const categoryId = (await this.db.system((tx) => tx.row(`SELECT id FROM core.categories WHERE slug = $1`, [category])))!.id
    const { id } = await this.admin.ok('POST', `/desk/suppliers/${supplier.id}/offers`, { title: 'OrbitERP Cloud', description: 'Orbit Systems flagship ERP', categoryId, billing: 'monthly', currency: 'USD', pricingModel: 'net', netPrice: '750', whiteLabelAllowed: true, ...over })
    return id
  }
  async partnerFor(...productIds: string[]) {
    const partner = await this.org('partner')
    for (const id of productIds) await this.join(partner, id)
    return partner
  }
  async join(partner: Client, productId: string) {
    await partner.ok('POST', `/partner/products/${productId}/apply`, { agreementVersion: 1 })
    const ps = (await this.admin.ok('GET', '/desk/approvals')).partnerships.find((p: Json) => p.status === 'applied')
    await this.admin.ok('POST', `/desk/partnerships/${ps.id}/decision`, { status: 'approved' })
  }
  lead(productId: string, over: Json = {}) {
    const n = ++this.n
    return { productId, companyName: `Client ${createHash('md5').update(String(n)).digest('hex').slice(0, 14)}`, country: 'US', website: `client${n}.example`, contactName: 'Dana Buyer', contactEmail: `dana@client${n}.example`, contactPhone: '+1 555 010 9999', requirement: '120 users, 5 branches', consent: true, ...over }
  }
  async deal(partner: Client, productId: string, over: Json = {}): Promise<string> {
    const lead = await partner.ok('POST', '/partner/leads', this.lead(productId, over))
    return (await this.admin.ok('POST', `/desk/leads/${lead.id}/decision`, { decision: 'accepted' })).dealId
  }
  async win(dealId: string, over: Json = {}): Promise<{ orderId: string; customerToken: string }> { return this.admin.ok('POST', `/desk/deals/${dealId}/win`, { quantity: 1, taxBps: 0, ...over }) }
  async pay(token: string) {
    const { invoices } = (await this.call('GET', `/pay/${token}`)).body
    for (const i of invoices.filter((x: Json) => x.status === 'open')) {
      const r = await this.call('POST', `/pay/${token}/invoices/${i.id}`)
      if (r.status !== 200) throw new Error(r.text)
    }
  }
  async payout() {
    await this.sweep()
    const batch = await this.admin.ok('POST', '/desk/payouts', {})
    for (const p of (await this.admin.ok('GET', '/desk/money')).payouts.filter((x: Json) => x.status === 'processing')) await this.admin.ok('POST', `/desk/payouts/${p.id}/settle`, { status: 'paid', bankReference: `BANK-${p.ref}` })
    return batch
  }
  /** Net ledger balance of one account for one organization, as credits. */
  async owed(orgId: string): Promise<{ held: bigint; released: bigint }> {
    return (await this.db.system((tx) => tx.row<{ held: bigint; released: bigint }>(`SELECT coalesce(-sum(amount_minor) FILTER (WHERE account LIKE '%_held'), 0)::bigint AS held, coalesce(-sum(amount_minor) FILTER (WHERE account LIKE '%_released'), 0)::bigint AS released FROM core.ledger_entries WHERE org_id = $1`, [orgId])))!
  }
  /** Sums that must hold at any moment, whatever has happened. */
  async checkBooks() {
    const bad = await this.db.system((tx) => tx.rows(`SELECT t.entity_id, t.currency, sum(l.amount_minor) FROM core.ledger_entries l JOIN core.ledger_transactions t ON t.id = l.transaction_id GROUP BY 1, 2 HAVING sum(l.amount_minor) <> 0`))
    // What the payables say is still owed must equal what the ledger says is owed.
    const drift = await this.db.system((tx) => tx.rows(`
      WITH y AS (SELECT org_id, entity_id, currency, sum(amount_minor) FILTER (WHERE status NOT IN ('paid', 'clawed_back', 'reversed')) AS owed FROM core.payables GROUP BY 1, 2, 3),
           l AS (SELECT e.org_id, t.entity_id, t.currency, -sum(e.amount_minor) AS owed FROM core.ledger_entries e JOIN core.ledger_transactions t ON t.id = e.transaction_id WHERE e.org_id IS NOT NULL GROUP BY 1, 2, 3)
      SELECT * FROM y FULL JOIN l USING (org_id, entity_id, currency) WHERE coalesce(y.owed, 0) <> coalesce(l.owed, 0)`))
    // The sales report, with the money that belongs to no sale, must give exactly the profit in the books.
    const report = await this.admin.ok('GET', '/desk/sales'), profit = new Map<string, bigint>()
    for (const r of [...report.totals.map((t: Json) => [t.currency, t.profit]), ...report.other.map((t: Json) => [t.currency, t.total])]) profit.set(r[0], (profit.get(r[0]) ?? 0n) + BigInt(r[1]))
    for (const b of await this.db.system((tx) => tx.rows(`SELECT t.currency, -sum(l.amount_minor)::bigint AS profit FROM core.ledger_entries l JOIN core.ledger_transactions t ON t.id = l.transaction_id WHERE l.account IN ('platform_margin', 'gateway_fees') GROUP BY 1`)))
      if ((profit.get(b.currency) ?? 0n) !== BigInt(b.profit)) drift.push({ report: profit.get(b.currency), ...b })
    if (bad.length || drift.length) throw new Error(`Books do not agree: ${JSON.stringify([bad, drift], (_k, v) => typeof v === 'bigint' ? `${v}` : v)}`)
  }
}
export const CHECKLIST = { filesRebranded: true, metadataRemoved: true, neutralDemoAddress: true, noCompanyLinks: true }

export interface Supplier { id: string; detail(): Promise<Json> }

export class Client {
  constructor(private h: Harness, readonly token: string) {}
  req(method: string, path: string, body?: unknown) { return this.h.call(method, path, body, this.token) }
  /** Expects success and returns the body. */
  async ok(method: string, path: string, body?: unknown): Promise<Json> {
    const r = await this.req(method, path, body)
    if (r.status >= 300) throw new Error(`${method} ${path} → ${r.status} ${r.text}`)
    return r.body
  }
  /** Expects a refusal and returns the message. */
  async no(method: string, path: string, body?: unknown): Promise<string> {
    const r = await this.req(method, path, body)
    if (r.status < 400 || r.status >= 500) throw new Error(`${method} ${path} should have been refused, got ${r.status} ${r.text}`)
    return r.body.message
  }
}
