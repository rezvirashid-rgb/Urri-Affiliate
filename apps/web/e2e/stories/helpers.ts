import { type Browser, expect, type Page } from '@playwright/test'
import pg from 'pg'
import { databaseUrls } from '@app/db'
import { DEMO, open } from '../shared.ts'

const API = 'http://localhost:4100'
export const PASSWORD = 'story-password-1'
let n = 0
/** Addresses that no other story uses, so each one can run on its own. */
export const unique = (name: string) => `${name}-${Date.now().toString(36)}-${++n}${Math.random().toString(36).slice(2, 6)}@story.example`

export async function sql<T = Record<string, any>>(text: string, values: unknown[] = []): Promise<T[]> {
  const db = new pg.Client({ connectionString: databaseUrls('partner_platform_e2e').admin })
  await db.connect()
  try { return (await db.query(text, values)).rows as T[] } finally { await db.end() }
}
/** The newest email to an address. Nothing is really sent in tests, so it waits in the outbox. */
export const lastMail = async (to: string) => (await sql<{ subject: string; body: string }>(`SELECT subject, body FROM core.outbox WHERE channel = 'email' AND lower(recipient) = lower($1) ORDER BY created_at DESC LIMIT 1`, [to]))[0]
/** The newest email that carries a link of one kind. */
export const mailWith = async (to: string, path: string) => (await sql<{ subject: string; body: string }>(`SELECT subject, body FROM core.outbox WHERE channel = 'email' AND lower(recipient) = lower($1) AND body LIKE $2 ORDER BY created_at DESC LIMIT 1`, [to, `%/${path}%`]))[0]
export const linkIn = (mail: { body: string } | undefined, path: string) => new RegExp(`/${path}/[\\w-]+`).exec(mail!.body)![0]

export async function call(method: string, path: string, body?: unknown, token?: string) {
  const r = await fetch(API + path, { method, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? JSON.parse(text) : {}
}
export const desk = async () => (await call('POST', '/auth/login', { email: 'desk@demo.test', password: DEMO })).token as string

/** A partner made ready through the product's own API, for stories that start after joining. */
export async function newPartner(more: Record<string, unknown> = {}, approve = true) {
  const email = unique('partner'), organization = more.accountType === 'organization'
  const { token } = await call('POST', '/auth/register', { kind: 'partner', accountType: 'individual', acceptTerms: true, country: 'BD', name: 'Story Person', email, password: PASSWORD, ...(organization && { orgName: `Story Company ${++n}` }), ...more })
  const [{ org_id: id }] = await sql<{ org_id: string }>(`SELECT m.org_id FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE u.email = $1`, [email])
  if (approve) await call('POST', `/desk/organizations/${id}/approve`, undefined, await desk())
  return { email, id, token: token as string }
}

export async function enter(browser: Browser, email: string, password = PASSWORD): Promise<Page> {
  const page = await open(browser)
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: /^(Today|Hello)/ }).first()).toBeVisible()
  return page
}

export const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
export const productId = async (slug: string) => (await sql<{ id: string }>(`SELECT id FROM core.products WHERE slug = $1`, [slug]))[0]!.id

/** One person passes the courses of a demo product. Each seller has to, not only the business. */
export async function train(token: string, slug: string) {
  for (const { id: course, lessons } of await sql(`SELECT id, jsonb_array_length(lessons) AS lessons FROM core.courses WHERE product_id = $1 AND status = 'published'`, [await productId(slug)])) {
    for (let lesson = 0; lesson < lessons; lesson++) await call('POST', `/partner/courses/${course}/lessons`, { lesson }, token)
    await call('POST', `/partner/courses/${course}/test`, { answers: [1, 0] }, token)
  }
}

/** A new partner who has finished everything needed to sell these demo products. */
export async function seller(slugs: string[] = ['business-suite'], more: Record<string, unknown> = {}) {
  const partner = await newPartner(more), staff = await desk()
  for (const slug of slugs) {
    const id = await productId(slug)
    await call('POST', `/partner/products/${id}/apply`, { agreementVersion: 1, pitch: 'Stories' }, partner.token)
    const asked = (await call('GET', '/desk/approvals', undefined, staff)).partnerships.find((p: any) => p.status === 'applied' && p.org_id === partner.id)
      ?? (await sql(`SELECT id FROM core.partnerships WHERE partner_org_id = $1 AND product_id = $2`, [partner.id, id]))[0]
    await call('POST', `/desk/partnerships/${asked.id}/decision`, { status: 'approved' }, staff)
    await train(partner.token, slug)
    await call('POST', '/partner/commitments', { productId: id, name: 'Story Person', accept: true }, partner.token)
  }
  return partner
}

/** A published product of its own, for stories that change one. */
export async function newProduct(name = `Story Product ${unique('p').split('@')[0]}`) {
  const staff = await desk()
  const [{ id: supplierId }] = await sql(`SELECT o.id FROM core.supplier_records s JOIN core.organizations o ON o.id = s.org_id WHERE o.name = 'Vega Cloudworks'`)
  const [{ category_id: categoryId }] = await sql(`SELECT category_id FROM core.products WHERE slug = 'people-desk'`)
  const { id } = await call('POST', '/desk/products', { supply: { supplierId, whiteLabelAllowed: true, categoryId, billing: 'monthly', currency: 'USD', pricingModel: 'net', netPrice: '280' },
    brandMode: 'platform', salesControl: 'shared', name, summary: 'Made for one story', description: 'Made for one story.', price: '400', workflow: 'subscription', commission: [{ key: 'share', kind: 'percent', rateBps: 1000, triggers: ['first_sale', 'recurring'] }] }, staff)
  await call('POST', `/desk/products/${id}/publish`, { filesRebranded: true, metadataRemoved: true, neutralDemoAddress: true, noCompanyLinks: true }, staff)
  const [{ slug }] = await sql(`SELECT slug FROM core.products WHERE id = $1`, [id])
  return { id: id as string, slug: slug as string, name }
}

/** Registers a referral through the API, for stories that start with one. */
/** A name unlike any other in the test database, so it is not taken for a possible duplicate. */
const madeUpName = () => Array.from({ length: 9 }, () => 'bdfgklmnprstvz'[Math.floor(Math.random() * 14)]! + 'aeiou'[Math.floor(Math.random() * 5)]!).join('').replace(/^./, (c) => c.toUpperCase())
export async function lead(partner: { token: string }, product: string, company = madeUpName(), more: Record<string, unknown> = {}) {
  const domain = `${company.toLowerCase().replace(/[^a-z0-9]/g, '')}.example`
  const r = await call('POST', '/partner/leads', { productId: await productId(product), companyName: company, country: 'BD', website: domain, contactName: 'Dana Buyer', contactEmail: `dana@${domain}`, contactPhone: `+88017${String(Math.random()).slice(2, 10)}`, requirement: 'Needs it this quarter', consent: true, ...more }, partner.token)
  return { id: r.id as string, company, domain }
}

/** One referral won, invoiced and paid, all through the product's own API, with a click and a second referral beside it. */
export async function sale(more: Record<string, unknown> = {}, from?: { token: string; email: string; id: string }) {
  const partner = from ?? await seller(['business-suite'], more), staff = await desk()
  const id = await productId('business-suite')
  await call('POST', '/partner/links', { productId: id, campaign: 'Trade fair', channel: 'Event' }, partner.token)
  const { code } = (await call('GET', '/partner/links', undefined, partner.token)).links[0]
  await fetch(`${API}/public/links/${code}`)
  const first = await lead(partner, 'business-suite')
  await lead(partner, 'business-suite')
  const { dealId } = await call('POST', `/desk/leads/${first.id}/decision`, { decision: 'accepted' }, staff)
  const order = await call('POST', `/desk/deals/${dealId}/win`, { quantity: 1, taxBps: 0 }, staff)
  for (const i of (await call('GET', `/pay/${order.customerToken}`)).invoices) if (i.status === 'open') await call('POST', `/pay/${order.customerToken}/invoices/${i.id}`)
  return { partner, company: first.company, orderId: order.orderId as string, dealId: dealId as string }
}
/** Delivers an order and runs the work that time brings. Money is let go when its refund period is also over. */
export async function ripen(orderId: string) {
  const staff = await desk()
  await call('POST', `/desk/orders/${orderId}/delivered`, { note: 'Done' }, staff)
  await call('POST', '/desk/sweep', undefined, staff)
}
/** No refund period for sales made from now on, so their money can be paid out within the test. */
export const noHoldingPeriod = () => sql(`UPDATE core.settings SET value = '0' WHERE key = 'refund_hold_days'`)
/** A bank account for a partner, checked by the desk. */
export async function payoutAccount(token: string, partnerId: string, institution = 'BRAC Bank', verify = true) {
  await call('POST', '/account/payout-accounts', { method: 'bank', holder: 'Story Person', institution, country: 'BD', accountNumber: String(Math.random()).slice(2, 14) }, token)
  const [{ id }] = await sql(`SELECT id FROM core.payout_accounts WHERE org_id = $1 AND institution = $2 ORDER BY created_at DESC LIMIT 1`, [partnerId, institution])
  if (verify) await call('POST', `/desk/payout-accounts/${id}/decision`, { status: 'verified' }, await desk())
  return id as string
}
