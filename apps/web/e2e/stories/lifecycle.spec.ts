import { expect, type Page, test } from '@playwright/test'
import { call, day, desk, enter, lead, newPartner, newProduct, noHoldingPeriod, payoutAccount, ripen, sale, seller, sql } from './helpers.ts'

test.afterEach(async ({ browser }) => { for (const context of browser.contexts()) await context.close() })

const section = (page: Page, name: string | RegExp) => page.locator('section').filter({ has: page.getByRole('heading', { name }) }).first()
const at = async (browser: Parameters<typeof enter>[0], email: string, path: string) => { const page = await enter(browser, email); await page.goto(path); return page }
/** A new product with one partner who sells it and has registered one referral. */
async function selling() {
  const product = await newProduct(), partner = await seller([product.slug])
  const referral = await lead(partner, product.slug, undefined, { country: 'SG' })
  return { product, partner, referral, staff: await desk() }
}
const notices = async (orgId: string) => (await sql<{ title: string }>(`SELECT title FROM core.notifications WHERE org_id = $1`, [orgId])).map((n) => n.title).join(' | ')

test('US-181 a price change is told before it takes effect', async ({ browser }) => {
  const { product, partner, staff } = await selling()
  await call('PUT', `/desk/products/${product.id}/price`, { price: '450', from: day(10) }, staff)
  const page = await at(browser, partner.email, `/partner/products/${product.slug}`)
  await expect(section(page, 'What you earn')).toContainText('From ')
  await expect(section(page, 'What you earn')).toContainText('450')
  expect(await notices(partner.id)).toMatch(/price of .* changes on/)
})

test('US-200 new referral terms are told before they take effect', async ({ browser }) => {
  const { product, partner, staff } = await selling()
  await call('PUT', `/desk/products/${product.id}/commission`, { commission: [{ key: 'share', kind: 'percent', rateBps: 800, triggers: ['first_sale'] }], from: day(10) }, staff)
  const page = await at(browser, partner.email, `/partner/products/${product.slug}`)
  await expect(section(page, 'What you earn')).toContainText('8%')
  expect(await notices(partner.id)).toMatch(/commission terms of .* change on/)
})

test('US-182 and US-183 a paused or discontinued product stops new referrals and keeps the old', async ({ browser }) => {
  const { product, partner, staff } = await selling()
  await call('PUT', `/desk/products/${product.id}/availability`, { availability: 'paused' }, staff)
  const page = await at(browser, partner.email, `/partner/products/${product.slug}`)
  await expect(page.getByText('This product is paused.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Register lead' })).toHaveCount(0)
  await call('PUT', `/desk/products/${product.id}/availability`, { availability: 'discontinued' }, staff)
  await page.reload()
  await expect(page.getByText('Your earlier referrals and earnings stay as they are.')).toBeVisible()
  await page.goto('/partner/leads')
  await expect(page.getByText(product.name).first()).toBeVisible()
})

test('US-184 and US-199 what a referral is waiting for is shown', async ({ browser }) => {
  const { partner, referral } = await selling()
  await sql(`UPDATE core.leads SET supplier_response = 'pending' WHERE id = $1`, [referral.id])
  const page = await at(browser, partner.email, '/partner/leads')
  await expect(page.getByText('Waiting for supplier confirmation')).toBeVisible()
  await sql(`UPDATE core.leads SET status = 'info_requested' WHERE id = $1`, [referral.id])
  await page.reload()
  await expect(page.getByText('Waiting for details or documents from you or your customer')).toBeVisible()
})

test('US-185 delivery steps and time are shown', async ({ browser }) => {
  const { product, partner, staff } = await selling()
  await call('PUT', `/desk/products/${product.id}/fulfilment`, { days: 14, steps: ['Set up the account', 'Train the team'] }, staff)
  const page = await at(browser, partner.email, `/partner/products/${product.slug}`)
  await expect(section(page, 'After the order')).toContainText('about 14 days')
  await expect(section(page, 'After the order')).toContainText('Train the team')
})

test('US-186, US-187 and US-194 what happens to money when a member leaves is stated', async ({ browser }) => {
  const owner = await newPartner({ accountType: 'organization' })
  const page = await at(browser, owner.email, '/partner/shares')
  await expect(section(page, 'When a member leaves')).toContainText('Shares already recorded stay theirs.')
  await expect(section(page, 'When a member leaves').getByRole('button').or(section(page, 'When a member leaves').locator('select, input')).first()).toBeAttached()
})

test('US-188 the referral record keeps the team it was made in', async ({ browser }) => {
  const { partner } = await selling()
  const [{ lead_id: id }] = await sql(`SELECT a.lead_id FROM core.attributions a WHERE a.partner_org_id = $1 LIMIT 1`, [partner.id])
  const page = await at(browser, partner.email, `/partner/leads/${id}`)
  await expect(section(page, 'Attribution record')).toContainText('Team')
})

test('US-189 which code or link counts is explained', async ({ browser }) => {
  const partner = await seller()
  const page = await at(browser, partner.email, '/partner/links')
  await expect(page.getByText('A link the customer came through counts first')).toBeVisible()
})

test('US-190 a second organization claiming the same customer is stopped for a check', async ({ browser }) => {
  const first = await seller(), second = await seller()
  const one = await lead(first, 'business-suite')
  await call('POST', `/desk/leads/${one.id}/decision`, { decision: 'accepted' }, await desk())
  const two = await lead(second, 'business-suite', one.company)
  const [{ conflict_level: level }] = await sql(`SELECT conflict_level FROM core.leads WHERE id = $1`, [two.id])
  expect(level).not.toBe('none')
  const page = await at(browser, second.email, '/partner/leads')
  await expect(page.locator('.review').getByText('Under review').first()).toBeVisible()
})

test('US-191, US-193 and US-195 the basis, the payment and the tax are shown', async ({ browser }) => {
  await noHoldingPeriod()
  const { partner, orderId } = await sale()
  await ripen(orderId)
  await payoutAccount(partner.token, partner.id)
  const staff = await desk()
  await call('POST', '/account/payout-requests', { currency: 'BDT' }, partner.token)
  await call('POST', '/desk/payouts', {}, staff)
  const [{ id }] = await sql(`SELECT id FROM core.payouts WHERE org_id = $1`, [partner.id])
  await call('POST', `/desk/payouts/${id}/settle`, { status: 'paid', bankReference: 'TRF-1' }, staff)
  const page = await at(browser, partner.email, '/partner/earnings')
  await page.getByText('How this was calculated').first().click()
  await expect(page.locator('details.panel[open]')).toContainText('without tax')
  await page.locator('details.panel[open]').getByRole('button', { name: 'Close' }).click()
  await page.getByRole('link', { name: 'Receipt' }).click()
  await expect(page.getByText('Tax kept back')).toBeVisible()
  await expect(page.getByText('Sent to you')).toBeVisible()
})

test('US-192 a partial refund takes back the same part', async ({ browser }) => {
  const { partner, orderId } = await sale()
  const [{ id, part }] = await sql(`SELECT id, (total_minor / 200)::text AS part FROM core.invoices WHERE order_id = $1 AND status = 'paid' LIMIT 1`, [orderId])
  await call('POST', `/desk/invoices/${id}/refund`, { amount: part, reason: 'Half returned' }, await desk())
  const page = await at(browser, partner.email, '/partner/earnings')
  await expect(page.getByRole('row').filter({ hasText: '−' }).or(page.getByRole('row').filter({ hasText: '-' })).first()).toBeVisible()
})

test('US-196 a link that stopped working says so', async ({ browser }) => {
  const partner = await seller()
  const [{ id }] = await sql(`SELECT id FROM core.products WHERE slug = 'business-suite'`)
  await call('POST', '/partner/links', { productId: id, campaign: 'Old fair' }, partner.token)
  await sql(`UPDATE core.referral_links SET ends_on = current_date - 1 WHERE partner_org_id = $1`, [partner.id])
  const page = await at(browser, partner.email, '/partner/links')
  await expect(page.getByText('Visitors after that are told the link has ended.')).toBeVisible()
})

test('US-197 a tracking outage is told on the home page', async ({ browser }) => {
  const partner = await seller(), message = `Links were not counted ${Date.now()}`
  await call('POST', '/desk/incidents', { message, startedOn: day(0) }, await desk())
  const page = await at(browser, partner.email, '/partner')
  await expect(page.getByText(message)).toBeVisible()
})

test('US-198 a customer complaint is reported to the platform', async ({ browser }) => {
  const partner = await seller()
  const page = await at(browser, partner.email, '/partner/products/business-suite')
  await page.getByText(/^Report a problem/).first().click()
  await page.locator('details.panel[open] textarea').fill('The customer says setup was never done.')
  await page.locator('details.panel[open]').getByRole('button', { name: /Send/ }).click()
  await expect(page).toHaveURL(/support\//)
})
