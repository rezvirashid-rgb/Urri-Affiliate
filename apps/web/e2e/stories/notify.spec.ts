import { expect, type Page, test } from '@playwright/test'
import { call, day, desk, enter, newProduct, noHoldingPeriod, PASSWORD, payoutAccount, ripen, sale, seller, sql, unique } from './helpers.ts'

test.afterEach(async ({ browser }) => { for (const context of browser.contexts()) await context.close() })

const panel = (page: Page) => page.locator('details.panel[open]')
const news = async (browser: Parameters<typeof enter>[0], email: string) => { const page = await enter(browser, email); await page.goto('/partner/news'); return page }
const has = (page: Page, text: RegExp) => expect(page.getByRole('link', { name: text }).first()).toBeVisible()
const titles = async (orgId: string) => (await sql<{ title: string }>(`SELECT title FROM core.notifications WHERE org_id = $1`, [orgId])).map((n) => n.title).join(' | ')

test('US-131, US-132 and US-140 new referrals and sales are told, and kept in a list', async ({ browser }) => {
  const { partner, company } = await sale()
  const page = await news(browser, partner.email)
  await has(page, new RegExp(company))
  await has(page, /won|sale|converted|paid/i)
})

test('US-133 and US-137 money events are told: earned, ready, asked for and paid', async ({ browser }) => {
  await noHoldingPeriod()
  const { partner, orderId } = await sale(), staff = await desk()
  await ripen(orderId)
  await payoutAccount(partner.token, partner.id)
  await call('POST', '/account/payout-requests', { currency: 'BDT' }, partner.token)
  await call('POST', '/desk/payouts', {}, staff)
  const [{ id }] = await sql(`SELECT id FROM core.payouts WHERE org_id = $1`, [partner.id])
  await call('POST', `/desk/payouts/${id}/settle`, { status: 'paid', bankReference: 'TRF-NOTE' }, staff)
  // A refund after that changes the commission, and is told as well.
  const [{ id: invoice, amount }] = await sql(`SELECT id, (total_minor / 100)::text AS amount FROM core.invoices WHERE order_id = $1 AND status = 'paid' LIMIT 1`, [orderId])
  await call('POST', `/desk/invoices/${invoice}/refund`, { amount, reason: 'Customer cancelled' }, staff)
  const page = await news(browser, partner.email)
  for (const told of [/commission is ready to be paid/i, /Withdrawal of .* requested/i, /is on its way to you/i, /refund changed your commission/i]) await has(page, told)
})

test('US-134 sellers are told when a product changes price or availability', async () => {
  const product = await newProduct(), partner = await seller([product.slug]), staff = await desk()
  await call('PUT', `/desk/products/${product.id}/price`, { price: '450' }, staff)
  await call('PUT', `/desk/products/${product.id}/availability`, { availability: 'paused' }, staff)
  const all = await titles(partner.id)
  expect(all).toMatch(new RegExp(`price.*${product.name}|${product.name}.*price`, 'i'))
  expect(all).toMatch(/paus|not available|availab/i)
})

test('US-135 sellers are told about a new campaign', async ({ browser }) => {
  const product = await newProduct(), partner = await seller([product.slug])
  await call('POST', '/desk/campaigns', { productId: product.id, title: 'Spring drive', terms: 'Extra attention this month.', startsOn: day(0), endsOn: day(20) }, await desk())
  const page = await news(browser, partner.email)
  await has(page, /Spring drive/)
})

test('US-136 a member is told when their role changes', async ({ browser }) => {
  const owner = await seller(['business-suite'], { accountType: 'organization' }), email = unique('member')
  const { link } = await call('POST', '/account/team/invites', { email, role: 'member' }, owner.token)
  await call('POST', `/auth/invites/${link.split('/').pop()}`, { name: 'Sam Member', password: PASSWORD })
  const [{ id }] = await sql(`SELECT id FROM core.users WHERE email = $1`, [email])
  await call('PUT', `/account/team/${id}`, { role: 'viewer' }, owner.token)
  const page = await news(browser, email)
  await has(page, /Your role is now Viewer/)
})

test('US-138 a partner chooses how to be told', async ({ browser }) => {
  const partner = await seller()
  const page = await enter(browser, partner.email)
  await page.goto('/partner/profile')
  const row = page.locator('ul.todo li').filter({ hasText: /Referral|Lead/i }).first()
  await row.getByRole('checkbox', { name: /Email/ }).uncheck()
  await row.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved').first()).toBeVisible()
  await page.reload()
  await expect(row.getByRole('checkbox', { name: /Email/ })).not.toBeChecked()
})

test('US-139 a partner writes to the support team inside the platform', async ({ browser }) => {
  const partner = await seller()
  const page = await enter(browser, partner.email)
  await page.goto('/partner/messages')
  await page.getByText('Write to our team').click()
  await panel(page).getByLabel('Subject').fill('A question about my link')
  await panel(page).locator('textarea').fill('Where can I see the clicks?')
  await panel(page).getByRole('button', { name: 'Send message' }).click()
  await expect(page).toHaveURL(/messages\//)
  await expect(page.getByText('Where can I see the clicks?').first()).toBeVisible()
})
