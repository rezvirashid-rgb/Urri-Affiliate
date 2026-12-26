import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { QuotesService } from '../src/billing/quotes.service.ts'
import { codeAt, stepOf } from '../src/identity/totp.ts'
import { OutboxService } from '../src/outbox/outbox.service.ts'
import { Harness } from './harness.ts'

const h = new Harness()
beforeAll(async () => { await h.start('partner_platform_test_operations') }, 120_000)
afterAll(() => h.stop())
const desk = (sql: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(sql, params))

describe('timed jobs', () => {
  it('US-213 and US-214 a failing job leaves the others finished, asks for help once and recovers', async () => {
    const quotes = h.app.get(QuotesService), real = quotes.expire.bind(quotes)
    quotes.expire = async () => { throw new Error('broken on purpose') }
    for (let i = 0; i < 4; i++) expect((await h.sweep()).failed).toEqual(['quotes'])
    expect((await desk(`SELECT count(*)::int AS n FROM core.job_runs WHERE last_ok IS NOT NULL`))[0]!.n).toBeGreaterThan(10)
    expect(await desk(`SELECT title FROM core.tasks WHERE kind = 'system' AND status = 'open'`)).toEqual([{ title: 'The "quotes" job keeps failing' }])
    expect((await h.call('GET', '/health')).status).toBe(503)
    expect((await h.admin.ok('GET', '/desk/jobs'))[0]).toMatchObject({ name: 'quotes', failures: 4 })

    quotes.expire = real
    expect((await h.sweep()).failed).toEqual([])
    expect(await desk(`SELECT 1 FROM core.tasks WHERE kind = 'system' AND status = 'open'`)).toEqual([])
    expect((await h.call('GET', '/health')).status).toBe(200)
  })

  it('US-220 a message that finally fails becomes a task, and retrying closes it', async () => {
    const [m] = await desk(`INSERT INTO core.outbox (channel, recipient, subject, body, attempts) VALUES ('webhook', 'https://127.0.0.1/x', 'test', '{}', 5) RETURNING id`)
    await h.app.get(OutboxService).deliver()
    expect(await desk(`SELECT title FROM core.tasks WHERE kind = 'system' AND status = 'open'`)).toHaveLength(1)
    await h.admin.ok('POST', `/desk/outbox/${m!.id}/retry`)
    expect(await desk(`SELECT 1 FROM core.tasks WHERE kind = 'system' AND status = 'open'`)).toEqual([])
  })
})

describe('long lists', () => {
  it('US-216 reach records beyond the first page', async () => {
    const me = (await desk(`SELECT id FROM core.users LIMIT 1`))[0]!.id
    await desk(`INSERT INTO core.domain_events (actor_kind, actor_user_id, type, subject_type, subject_id, summary) SELECT 'platform', $1, 'test.row', 'organization', $1, 'row ' || n FROM generate_series(1, 250) n`, [me])
    const first = await h.admin.ok('GET', '/desk/audit?type=test.row'), second = await h.admin.ok('GET', '/desk/audit?type=test.row&page=2')
    expect([first.length, second.length]).toEqual([200, 50])
    expect(new Set([...first, ...second].map((e) => e.id)).size).toBe(250)
    for (const p of ['leads', 'deals', 'demos', 'quotes', 'enquiries', 'money', 'tickets']) await h.admin.ok('GET', `/desk/${p}?page=2`)
  })
})

describe('sign-in protection', () => {
  const rule = (value: number) => desk(`UPDATE core.settings SET value = $1 WHERE key = 'require_two_step'`, [value])
  const PASSWORD = 'test-password-1'

  it('US-201 keeps the team and money handlers out until two-step sign-in is set up', async () => {
    const partner = await h.org('partner')
    await rule(1)
    for (const who of [h.admin, partner]) {
      expect((await who.req('GET', who === h.admin ? '/desk/home' : '/partner/home')).body).toMatchObject({ setUpTwoStep: true })
      expect((await who.ok('GET', '/auth/me')).setUpTwoStep).toBe(true)
    }
    const { secret } = await partner.ok('POST', '/auth/two-step')
    const key = /Key: (\w+)/.exec(secret)![1]!
    await partner.ok('POST', '/auth/two-step/confirm', { code: codeAt(key, stepOf(Date.now())) })
    await partner.ok('GET', '/partner/home')
    expect(await partner.no('POST', '/auth/two-step/off', { password: PASSWORD })).toMatch(/cannot be turned off/)
    await rule(0)

    const id = (await partner.ok('GET', '/auth/me')).id
    await h.admin.ok('POST', `/desk/users/${id}/two-step/reset`, { reason: 'Lost the phone, checked by video call' })
    expect((await partner.req('GET', '/auth/me')).status).toBe(401)
  })

  it('stops password guessing', async () => {
    const who = await h.org('partner'), { email } = await who.ok('GET', '/auth/me')
    const attempt = (password: string) => h.call('POST', '/auth/login', { email, password })
    for (let i = 0; i < 10; i++) expect((await attempt('wrong-password')).status).toBe(401)
    expect((await attempt(PASSWORD)).status).toBe(429)
    expect((await desk(`SELECT count(*)::int AS n FROM core.rate_limits WHERE key LIKE '%@%'`))[0]!.n).toBe(0)
  })

  it('US-202 forgets the contact of an old lost deal that had no order', async () => {
    const product = await h.product(), partner = await h.partnerFor(product.id)
    const deal = await h.deal(partner, product.id)
    await desk(`UPDATE core.opportunities SET stage_type = 'lost', closed_at = '2020-01-01' WHERE id = $1`, [deal])
    const name = async () => (await desk(`SELECT l.contact_name FROM core.leads l JOIN core.opportunities o ON o.lead_id = l.id WHERE o.id = $1`, [deal]))[0]!.contact_name
    await h.admin.ok('PUT', '/desk/settings', { key: 'retention_years', value: 3 })
    expect((await h.sweep()).failed).toEqual([])
    expect(await name()).toBe('Removed')
    await h.admin.ok('PUT', '/desk/settings', { key: 'retention_years', value: 0 })
  })

  it('US-217 stops one address guessing across many accounts', async () => {
    const attempt = (email: string) => h.call('POST', '/auth/login', { email, password: 'wrong-password' })
    const before = process.env.RATE_LIMITS
    process.env.RATE_LIMITS = 'on'
    try {
      for (let i = 0; i < 50; i++) expect((await attempt(`guess${i}@example.com`)).status).toBe(401)
      expect((await attempt('guess-again@example.com')).status).toBe(429)
    } finally {
      process.env.RATE_LIMITS = before
      await desk(`DELETE FROM core.rate_limits`)
    }
  })

  it('forgets contacts of old unsuccessful referrals only when a period is set', async () => {
    const product = await h.product()
    const [e] = await desk(`INSERT INTO core.enquiries (product_id, company_name, country, contact_name, contact_email, message, wants_demo, created_at, wants_quote) VALUES ($1, 'Old Co', 'US', 'Old Person', 'old@example.com', 'hello', false, '2020-01-01', false) RETURNING id`, [product.id])
    const name = async () => (await desk(`SELECT contact_name FROM core.enquiries WHERE id = $1`, [e!.id]))[0]!.contact_name
    await h.sweep()
    expect(await name()).toBe('Old Person')
    await h.admin.ok('PUT', '/desk/settings', { key: 'retention_years', value: 3 })
    expect((await h.sweep()).failed).toEqual([])
    expect(await name()).toBe('Removed')
  })
})

describe('money safety', () => {
  const rule = (value: number) => desk(`UPDATE core.settings SET value = $1 WHERE key = 'second_person'`, [value])
  const terms = { commission: [{ key: 'sale', kind: 'percent', rateBps: 700, triggers: ['first_sale'] }] }

  it('US-222 holds a commission change until another person approves it', async () => {
    const product = await h.product()
    const email = 'second@desk.test'
    await h.admin.ok('POST', '/desk/staff', { email, role: 'finance' })
    const [mail] = await desk(`SELECT body FROM core.outbox WHERE recipient = $1 ORDER BY created_at DESC LIMIT 1`, [email])
    await h.call('POST', `/auth/invites/${/\/join\/([\w-]+)/.exec(mail!.body)![1]}`, { name: 'Second', password: 'test-password-1' })
    const finance = await h.login(email)
    const versions = async () => (await desk(`SELECT count(*)::int AS n FROM core.commission_policies WHERE product_id = $1`, [product.id]))[0]!.n
    const before = await versions()
    await rule(1)
    expect(await h.admin.ok('PUT', `/desk/products/${product.id}/commission`, terms)).toEqual({ status: 'needs_second' })
    expect(await versions()).toBe(before)
    expect(await h.admin.no('PUT', `/desk/products/${product.id}/commission`, terms)).toMatch(/already waiting/)
    const [waiting] = (await h.admin.ok('GET', '/desk/approvals')).changes
    expect(await h.admin.no('POST', `/desk/approvals/${waiting.id}`, { approve: 'yes' })).toMatch(/second person/)
    await finance.ok('POST', `/desk/approvals/${waiting.id}`, { approve: 'yes' })
    expect(await versions()).toBe(before + 1)
    expect(await finance.no('POST', `/desk/approvals/${waiting.id}`, { approve: 'yes' })).toMatch(/already been decided/)
    await rule(0)
  })

  it('does not let one person both enter and verify a bank account', async () => {
    const supplier = await h.supplier()
    await rule(1)
    await h.admin.ok('POST', `/desk/suppliers/${supplier.id}/accounts`, { method: 'bank', holder: 'S', institution: 'Test Bank', country: 'US', accountNumber: '123456789' })
    const [a] = await desk(`SELECT id FROM core.payout_accounts WHERE org_id = $1`, [supplier.id])
    expect(await h.admin.no('POST', `/desk/payout-accounts/${a!.id}/decision`, { status: 'verified' })).toMatch(/second person/)
    await rule(0)
  })

  it('US-215 raises a task when what is owed differs from the books', async () => {
    const partner = await h.org('partner')
    await desk(`WITH t AS (INSERT INTO core.ledger_transactions (entity_id, currency, kind, source_id) SELECT id, 'USD', 'release', gen_random_uuid() FROM core.legal_entities WHERE code = 'INTL' RETURNING id)
      INSERT INTO core.ledger_entries (transaction_id, account, org_id, amount_minor) SELECT t.id, v.account, v.org_id, v.amount FROM t, (VALUES ('cash', NULL::uuid, 100), ('partner_released', $1::uuid, -100)) AS v(account, org_id, amount)`, [partner.id])
    h.now = new Date(h.now.getTime() + 86_400_000)
    expect((await h.sweep()).failed).toEqual([])
    expect((await desk(`SELECT title FROM core.tasks WHERE dedupe_key LIKE 'books:%'`))[0]!.title).toMatch(/books do not agree.*USD/)
  })
})
