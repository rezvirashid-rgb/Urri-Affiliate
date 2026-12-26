import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Harness, type Json } from './harness.ts'
import { toPdf } from '../src/insights/pdf.ts'
import { queueEmail } from '../src/shared/core.ts'
import { toXlsx } from '../src/insights/xlsx.ts'

describe('notices, refusals, complaints, documents', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params))
  let product: Awaited<ReturnType<Harness['product']>>
  beforeAll(async () => { await h.start('partner_platform_test_notices'); product = await h.product() })
  afterAll(() => h.stop())

  it('puts a complaint on its product', async () => {
    const partner = await h.org('partner')
    await partner.ok('POST', '/account/tickets', { kind: 'complaint', productId: product.id, subject: 'Slow', body: 'Very slow today' })
    const page = await h.admin.ok('GET', `/desk/products/${product.id}`)
    expect(page.reports.map((r: Json) => r.subject)).toEqual(['Slow'])
  })

  it('names what a role lacks and whom to ask', async () => {
    const partner = await h.org('partner')
    await sql(`UPDATE core.memberships SET role = 'sales' WHERE org_id = $1`, [partner.id])
    expect(await partner.no('GET', '/account/blockers')).toMatch(/does not include "change the account and payout accounts"\. Ask /)
  })

  it('asks for a document by a date, flags it when late and closes it when sent', async () => {
    const partner = await h.org('partner')
    await h.admin.ok('POST', `/desk/organizations/${partner.id}/document-requests`, { label: 'Proof of address', dueOn: h.now.toISOString().slice(0, 10) })
    expect(await partner.ok('GET', '/account/document-requests')).toMatchObject([{ label: 'Proof of address', late: false }])
    h.advance(2)
    await h.sweep()
    expect(await sql(`SELECT 1 FROM core.tasks WHERE kind = 'late_document'`)).toHaveLength(1)
    await partner.ok('POST', '/account/verification', { label: 'Proof of address', mime: 'application/pdf', data: Buffer.from('%PDF-1.4').toString('base64') })
    expect(await partner.ok('GET', '/account/document-requests')).toEqual([])
  })

  it('flags a late setup step to the team and the partner', async () => {
    const own = await h.product(), partner = await h.partnerFor(own.id)
    await sql(`UPDATE core.products SET onboarding = ARRAY['Set up the account'] WHERE id = $1`, [own.id])
    const deal = await h.deal(partner, own.id)
    await h.win(deal)
    expect((await partner.ok('GET', `/partner/deals/${deal}`)).steps[0]).toMatchObject({ title: 'Set up the account', done_at: null })
    h.advance(30)
    await h.sweep(); await h.sweep()
    expect(await sql(`SELECT 1 FROM core.tasks WHERE kind = 'late_delivery'`)).toHaveLength(1)
    expect(await sql(`SELECT 1 FROM core.notifications WHERE title LIKE 'Setup is late%'`)).toHaveLength(1)
  })
})

describe('reports and files', () => {
  const h = new Harness()
  beforeAll(async () => { await h.start('partner_platform_test_notices') })
  afterAll(() => h.stop())

  it('reads an Excel file as a list', async () => {
    const partner = await h.org('partner')
    const data = toXlsx([['email', 'role'], ['a@b.example', 'sales'], ['with, comma', 'x']]).toString('base64')
    expect((await partner.ok('POST', '/account/excel', { data })).sheet).toBe('email,role\na@b.example,sales\n"with, comma",x')
    expect(await partner.no('POST', '/account/excel', { data: Buffer.from('not a zip').toString('base64') })).toMatch(/not an Excel/)
  })

  it('shows totals for the chosen dates, adding up to the members', async () => {
    const product = await h.product(), partner = await h.partnerFor(product.id)
    await h.deal(partner, product.id)
    const p = await partner.ok('GET', '/insights/performance')
    const sum = (rows: Json[]) => rows.reduce((n, r) => n + r.referrals, 0)
    expect(sum(p.totals)).toBe(sum(p.members))
    expect(sum(p.teams)).toBe(sum(p.totals))
    expect((await partner.ok('GET', '/insights')).funnel.leads).toBe(1)
    expect((await partner.ok('GET', '/insights?from=2000-01-01&to=2000-01-31')).funnel.leads).toBe(0)
  })

  it('makes a real PDF, with Bangla text', async () => {
    const pdf = await toPdf([['নাম', 'Amount'], ['রহিম ট্রেডার্স ৳ 100', 'x']], 'রিপোর্ট report')
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    expect(pdf.length).toBeGreaterThan(3000)
    const partner = await h.org('partner')
    const r = await partner.req('GET', '/insights/export/referrals?format=pdf')
    expect(r.status).toBe(200)
    expect(r.text.slice(0, 5)).toBe('%PDF-')
  })
})

describe('the team', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params))
  beforeAll(async () => { await h.start('partner_platform_test_notices') })
  afterAll(() => h.stop())

  it('sees a partner\'s screen read only, recorded and told once a day', async () => {
    const partner = await h.org('partner')
    expect((await h.admin.ok('GET', `/desk/organizations/${partner.id}/screen`)).leads).toEqual([])
    await h.admin.ok('GET', `/desk/organizations/${partner.id}/screen`)
    expect(await sql(`SELECT 1 FROM core.domain_events WHERE type = 'organization.screen_viewed'`)).toHaveLength(1)
    expect(await sql(`SELECT 1 FROM core.notifications n JOIN core.memberships m ON m.user_id = n.user_id WHERE m.org_id = $1 AND n.title LIKE '%looked at your account screen%'`, [partner.id])).toHaveLength(1)
  })

  it('lists for each specialist the changes that are closed, matching what is refused', async () => {
    expect(await h.admin.ok('GET', '/desk/closed')).toEqual([])
    const partner = await h.org('partner')
    await sql(`UPDATE core.memberships SET role = 'compliance' WHERE user_id IN (SELECT id FROM core.users WHERE email = 'admin@platform.test')`)
    const rules: string[] = await h.admin.ok('GET', '/desk/closed')
    const shut = (method: string, path: string) => rules.some((r) => { const [m, p] = r.split(' '); return m === method && new RegExp(p!).test(path) })
    expect(shut('POST', `/desk/organizations/${partner.id}/approve`)).toBe(false)
    expect(shut('POST', '/desk/campaigns')).toBe(true)
    expect(await h.admin.no('POST', '/desk/campaigns', {})).toMatch(/does not include/)
  })

})

describe('Bangla', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params))
  beforeAll(async () => { await h.start('partner_platform_test_notices') })
  afterAll(() => h.stop())

  it('emails a person who reads Bangla in Bangla', async () => {
    const partner = await h.org('partner')
    await partner.ok('PUT', '/auth/me/language', { language: 'bn' })
    await h.admin.ok('GET', `/desk/organizations/${partner.id}/screen`)
    const [{ email }] = await sql(`SELECT u.email FROM core.users u JOIN core.memberships m ON m.user_id = u.id WHERE m.org_id = $1`, [partner.id]) as any
    await h.db.system((tx) => queueEmail(tx, { to: email, template: 'update', values: { title: 'You can now sell Route Planner' } }))
    expect((await sql(`SELECT subject FROM core.outbox WHERE recipient = $1 ORDER BY created_at DESC LIMIT 1`, [email]))[0]!.subject).toBe('আপনি এখন Route Planner বিক্রি করতে পারেন')
  })
})
