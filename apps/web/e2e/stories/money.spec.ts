import { expect, type Page, test } from '@playwright/test'
import { call, desk, enter, newPartner, noHoldingPeriod, PASSWORD, payoutAccount, ripen, sale, seller, sql, train, unique, newProduct } from './helpers.ts'

test.afterEach(async ({ browser }) => { for (const context of browser.contexts()) await context.close() })

const section = (page: Page, name: string | RegExp) => page.locator('section').filter({ has: page.getByRole('heading', { name }) }).first()
const panel = (page: Page) => page.locator('details.panel[open]')
const saved = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible()
const at = async (browser: Parameters<typeof enter>[0], email: string, path: string) => { const page = await enter(browser, email); await page.goto(path); return page }
async function member(owner: { token: string }, role = 'member', name = 'Sam Member') {
  const email = unique('member'), { link } = await call('POST', '/account/team/invites', { email, role }, owner.token)
  const { token } = await call('POST', `/auth/invites/${link.split('/').pop()}`, { name, password: PASSWORD })
  const [{ id }] = await sql(`SELECT id FROM core.users WHERE email = $1`, [email])
  return { email, id: id as string, token: token as string, name }
}
/** A sale brought by a member of an organization, so there is something to share. */
async function shared() {
  const owner = await seller(['business-suite'], { accountType: 'organization' }), sam = await member(owner)
  await train(sam.token, 'business-suite')
  const [{ id }] = await sql(`SELECT id FROM core.products WHERE slug = 'business-suite'`)
  await call('POST', '/partner/commitments', { productId: id, name: sam.name, accept: true }, sam.token)
  return { owner, sam }
}
const rule = (token: string, more: Record<string, unknown>) => call('POST', '/partner/share-rules', { startsOn: new Date().toISOString().slice(0, 10), ...more }, token)
const approveOwn = async (owner: { token: string }) => {
  const { rules } = await call('GET', '/partner/shares', undefined, owner.token)
  for (const r of rules.filter((x: any) => x.status === 'waiting')) await call('POST', `/partner/share-rules/${r.id}/decision`, { approve: 'yes', password: PASSWORD }, owner.token)
}
const myShares = async (token: string) => (await call('GET', '/partner/shares', undefined, token)).shares as Array<{ amount_minor: string }>

test('US-101 and US-102 the organization and each member have their own referral code', async ({ browser }) => {
  const { owner, sam } = await shared()
  const codes = await sql(`SELECT code, user_id FROM core.referral_codes WHERE org_id = $1`, [owner.id])
  expect(codes.filter((c) => !c.user_id)).toHaveLength(1)
  expect(codes.some((c) => c.user_id === sam.id)).toBeTruthy()
  expect(new Set(codes.map((c) => c.code)).size).toBe(codes.length)
  const page = await at(browser, sam.email, '/partner/links')
  await expect(page.getByText(codes.find((c) => c.user_id === sam.id)!.code).first()).toBeVisible()
})

test('US-103, US-104 and US-107 a share rule is previewed, then proposed', async ({ browser }) => {
  const { owner } = await shared()
  const page = await at(browser, owner.email, '/partner/shares')
  await page.getByText('Propose a rule').click()
  const form = page.locator('details[open]').filter({ hasText: 'Propose a rule' })
  await form.getByLabel('Kind of share').selectOption('percent')
  await form.locator('input[name="shareBps:percent"]').fill('40')
  await form.getByRole('button', { name: 'Propose rule' }).click()
  await saved(page, 'Proposed')
  await section(page, 'Try it on an amount').getByLabel('Commission you receive').fill('1000')
  await section(page, 'Try it on an amount').getByRole('button').click()
  await expect(section(page, 'Try it on an amount')).toContainText('400')
  await rule(owner.token, { kind: 'fixed', amount: '50', currency: 'BDT' })
  await page.reload()
  await expect(section(page, /Waiting for approval|Rules/)).toContainText(/50/)
})

test('US-105 and US-106 shares rise with results, and a team leader earns on the team', async ({ browser }) => {
  const { owner } = await shared()
  await rule(owner.token, { kind: 'tiered', shareBps: 2000, basis: 'wins', tier1From: '3', tier1Bps: 3000 })
  await rule(owner.token, { kind: 'percent', shareBps: 500, forLeader: true })
  await approveOwn(owner)
  const page = await at(browser, owner.email, '/partner/shares')
  await expect(section(page, 'Rules')).toContainText('30% from 3 wins')
  await expect(section(page, 'Rules')).toContainText('Team leaders')
})

test('US-108 a new rule leaves earlier referrals on their old terms', async () => {
  const { owner, sam } = await shared()
  await rule(owner.token, { kind: 'percent', shareBps: 4000 })
  await approveOwn(owner)
  await sale({}, { ...owner, token: sam.token })
  const before = await myShares(sam.token)
  expect(before.length).toBeGreaterThan(0)
  await rule(owner.token, { kind: 'percent', shareBps: 1000 })
  await approveOwn(owner)
  expect((await myShares(sam.token)).map((s) => s.amount_minor)).toEqual(before.map((s) => s.amount_minor))
})

test('US-109 another administrator approves a change of shares', async ({ browser }) => {
  const { owner } = await shared(), admin = await member(owner, 'admin', 'Ada Admin')
  await rule(owner.token, { kind: 'percent', shareBps: 2500 })
  const mine = await at(browser, owner.email, '/partner/shares')
  await expect(section(mine, 'Waiting for approval')).toContainText('Another owner or admin has to approve it')
  const theirs = await at(browser, admin.email, '/partner/shares')
  await section(theirs, 'Waiting for approval').getByRole('button', { name: 'Approve' }).click()
  await saved(theirs, 'Approved')
})

test('US-110 and US-118 a refund is shown as an adjustment with its reason', async ({ browser }) => {
  const { owner, sam } = await shared()
  await rule(owner.token, { kind: 'percent', shareBps: 4000 })
  await approveOwn(owner)
  const { orderId } = await sale({}, { ...owner, token: sam.token })
  const [{ id, amount }] = await sql(`SELECT id, (total_minor / 100)::text AS amount FROM core.invoices WHERE order_id = $1 AND status = 'paid' LIMIT 1`, [orderId])
  await call('POST', `/desk/invoices/${id}/refund`, { amount, reason: 'Customer cancelled' }, await desk())
  const page = await at(browser, owner.email, '/partner/earnings')
  await expect(section(page, 'Every payment, explained')).toContainText(/refund|money back|Customer cancelled/i)
  await page.goto('/partner/shares')
  await expect(page.getByText(/-|−/).first()).toBeVisible()
  expect((await myShares(sam.token)).reduce((n, s) => n + Number(s.amount_minor), 0)).toBe(0)
})

test('US-111, US-112, US-113, US-115 and US-117 a commission is worked out, explained and followed', async ({ browser }) => {
  const { partner, company } = await sale()
  const page = await at(browser, partner.email, '/partner/earnings')
  const list = section(page, 'Every payment, explained')
  await expect(list).toContainText(company)
  await list.getByText('How this was calculated').first().click()
  for (const part of ['Customer paid', 'Your terms', 'You earn', 'Held until']) await expect(panel(page)).toContainText(part)
  await expect(panel(page)).toContainText(/\d+(\.\d+)?%/)
  await expect(list.getByRole('row').filter({ hasText: company })).toContainText(/Waiting|Pending|Held/i)
})

test('US-114 the smallest withdrawal is known before there is money to withdraw', async ({ browser }) => {
  await sql(`INSERT INTO core.currency_rules (currency, min_payout_minor) VALUES ('BDT', 50000) ON CONFLICT (currency) DO UPDATE SET min_payout_minor = 50000`)
  const partner = await newPartner()
  const page = await at(browser, partner.email, '/partner/earnings')
  await expect(section(page, 'Withdraw')).toContainText('Smallest withdrawal')
  await expect(section(page, 'Withdraw')).toContainText('500')
})

test('US-116 sellers are told when commission terms change', async () => {
  const product = await newProduct(), partner = await seller([product.slug])
  await call('PUT', `/desk/products/${product.id}/commission`, { commission: [{ key: 'share', kind: 'percent', rateBps: 1500, triggers: ['first_sale', 'recurring'] }] }, await desk())
  const notes = await sql(`SELECT title FROM core.notifications WHERE org_id = $1`, [partner.id])
  expect(notes.map((n) => n.title).join(' ')).toContain('commission terms')
})

test('US-119 a partner disputes a commission', async ({ browser }) => {
  const { partner } = await sale()
  const page = await at(browser, partner.email, '/partner/earnings')
  await page.getByText('I disagree').first().click()
  await panel(page).locator('textarea').fill('The rate should be higher')
  await panel(page).getByRole('button', { name: 'Send' }).click()
  await expect(page).toHaveURL(/support\//)
  await expect(page.getByText('The rate should be higher').first()).toBeVisible()
})

test('US-120 a monthly statement can be saved', async ({ browser }) => {
  const { partner } = await sale()
  const page = await at(browser, partner.email, `/partner/statements/${new Date().toISOString().slice(0, 7)}`)
  await expect(page.getByRole('heading', { name: /Statement for/ })).toBeVisible()
  await expect(page.getByText('Earned').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible()
})

test('US-121 and US-122 a payout account is added and used only after it is checked', async ({ browser }) => {
  await noHoldingPeriod()
  const { partner, orderId } = await sale()
  await ripen(orderId)
  await payoutAccount(partner.token, partner.id, 'City Bank', false)
  const page = await at(browser, partner.email, '/partner/account')
  await expect(page.getByText('City Bank').first()).toBeVisible()
  await page.goto('/partner/earnings')
  await expect(section(page, 'Withdraw')).toContainText('We check it before we pay to it')
})

test('US-123 and US-124 several accounts are kept and one is the default', async ({ browser }) => {
  const partner = await newPartner()
  await payoutAccount(partner.token, partner.id, 'City Bank')
  const second = await payoutAccount(partner.token, partner.id, 'bKash')
  await call('PUT', `/account/payout-accounts/${second}/default`, undefined, partner.token)
  const page = await at(browser, partner.email, '/partner/account')
  await expect(page.getByText('City Bank').first()).toBeVisible()
  await expect(page.locator('li, tr, article').filter({ hasText: 'bKash' }).first()).toContainText(/default/i)
})

test('US-125, US-126 and US-127 a withdrawal is asked for, followed and cancelled', async ({ browser }) => {
  await noHoldingPeriod()
  const { partner, orderId } = await sale()
  await ripen(orderId)
  await payoutAccount(partner.token, partner.id)
  const page = await at(browser, partner.email, '/partner/earnings')
  await page.getByRole('button', { name: 'Withdraw BDT' }).click()
  await saved(page, 'Requested')
  await page.reload()
  await expect(section(page, 'Withdrawals')).toContainText('Requested')
  await section(page, 'Withdrawals').getByText('Cancel this withdrawal').click()
  await panel(page).getByRole('button', { name: 'Yes, cancel it' }).click()
  await saved(page, 'Cancelled')
  await page.reload()
  await expect(section(page, 'Withdraw')).toContainText('is ready')
})

/** A withdrawal taken by the desk as far as the bank. */
async function sent(outcome: { status: 'paid'; bankReference: string } | { status: 'failed'; note: string }) {
  await noHoldingPeriod()
  const { partner, orderId } = await sale(), staff = await desk()
  await ripen(orderId)
  await payoutAccount(partner.token, partner.id)
  await call('POST', '/account/payout-requests', { currency: 'BDT' }, partner.token)
  await call('POST', '/desk/payouts', {}, staff)
  const [{ id }] = await sql(`SELECT id FROM core.payouts WHERE org_id = $1 ORDER BY created_at DESC LIMIT 1`, [partner.id])
  await call('POST', `/desk/payouts/${id}/settle`, outcome, staff)
  return partner
}

test('US-128 a receipt follows a payment', async ({ browser }) => {
  const partner = await sent({ status: 'paid', bankReference: 'TRF-STORY-1' })
  const page = await at(browser, partner.email, '/partner/earnings')
  await section(page, 'Withdrawals').getByRole('link', { name: 'Receipt' }).click()
  await expect(page.getByText('TRF-STORY-1').first()).toBeVisible()
})

test('US-129 a failed payment says why and the money comes back', async ({ browser }) => {
  const partner = await sent({ status: 'failed', note: 'The account number was refused' })
  const page = await at(browser, partner.email, '/partner/earnings')
  await expect(section(page, 'Withdrawals')).toContainText('The account number was refused')
  await expect(section(page, 'Withdraw')).toContainText('is ready')
})

test('US-130 the organization is paid and then pays its own people', async ({ browser }) => {
  const { owner, sam } = await shared()
  await rule(owner.token, { kind: 'percent', shareBps: 4000 })
  await approveOwn(owner)
  await noHoldingPeriod()
  const { orderId } = await sale({}, { ...owner, token: sam.token })
  await ripen(orderId)
  await payoutAccount(owner.token, owner.id)
  const page = await at(browser, owner.email, '/partner/shares')
  await expect(section(page, 'What you owe your people')).toContainText('Sam Member')
  await page.getByText('Record a payment you made').click()
  const form = page.locator('details[open]').filter({ hasText: 'Record a payment you made' })
  await form.getByLabel('Amount paid').fill('10')
  await form.getByLabel('Bank or wallet reference').fill('BK-1001')
  await form.getByRole('button').last().click()
  await expect(section(page, 'Payments recorded')).toContainText('BK-1001')
})
