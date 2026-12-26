import { expect, type Page, test } from '@playwright/test'
import { call, day, desk, enter, lead, newPartner, newProduct, productId, seller, sql, unique } from './helpers.ts'

test.afterEach(async ({ browser }) => { for (const context of browser.contexts()) await context.close() })

const shelf = (page: Page, name: string) => page.locator('.shelf > li').filter({ hasText: name })
const browse = async (browser: Parameters<typeof enter>[0], query = '') => { const partner = await seller(); const page = await enter(browser, partner.email); await page.goto(`/partner/products${query}`); return { partner, page } }
const show = (page: Page) => page.getByRole('button', { name: 'Show', exact: true }).click()
const campaign = async (slug: string, more: Record<string, unknown> = {}) => {
  const title = `Story offer ${unique('c').split('@')[0]}`
  await call('POST', '/desk/campaigns', { productId: await productId(slug), title, terms: 'Offer for new customers only.', startsOn: day(0), endsOn: day(30), overrideReason: 'A short offer', ...more }, await desk())
  return title
}
const item = (page: Page, text: string) => page.locator('.review > li').filter({ hasText: text })

test('US-031 a partner browses all the products', async ({ browser }) => {
  const { page } = await browse(browser)
  for (const name of ['Business Suite', 'People Desk', 'Route Planner', 'FL-200 Packing Line']) await expect(shelf(page, name)).toBeVisible()
})

test('US-032 products are browsed by category', async ({ browser }) => {
  const { page } = await browse(browser)
  await page.getByLabel('Category').selectOption('Logistics and supply chain'); await show(page)
  await expect(shelf(page, 'Route Planner')).toBeVisible()
  await expect(shelf(page, 'People Desk')).toHaveCount(0)
})

test('US-033 a product is found by name, keyword or code', async ({ browser }) => {
  const { page } = await browse(browser)
  const code = /Code ([A-Z]+-\d+)/.exec(await shelf(page, 'Route Planner').innerText())![1]!
  for (const [words, found] of [['People Desk', 'People Desk'], ['payslips', 'People Desk'], [code, 'Route Planner']]) {
    await page.getByLabel('Search', { exact: true }).last().fill(words!); await show(page)
    await expect(shelf(page, found!)).toBeVisible()
    await expect(page.locator('.shelf > li')).toHaveCount(1)
  }
})

test('US-034 products are filtered by commission, price and availability', async ({ browser }) => {
  const { page } = await browse(browser)
  await page.getByLabel('Price up to').fill('500'); await show(page)
  await expect(shelf(page, 'People Desk')).toBeVisible()
  await expect(shelf(page, 'FL-200 Packing Line')).toHaveCount(0)
  await page.getByLabel('Commission at least, %').fill('90'); await show(page)
  await expect(page.getByText('No product matches')).toBeVisible()
  await page.goto('/partner/products?availability=active&show=selling')
  await expect(shelf(page, 'Business Suite')).toBeVisible()
  await expect(shelf(page, 'Route Planner')).toHaveCount(0)
})

test('US-035 a product page gives the information, price and terms', async ({ browser }) => {
  const { page } = await browse(browser, '/business-suite')
  await expect(page.getByText('One system for finance, stock, production and payroll').first()).toBeVisible()
  await expect(page.getByText('Price', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'What you earn' })).toBeVisible()
})

test('US-036 the commission is shown before a partner applies', async ({ browser }) => {
  const { page } = await browse(browser, '/people-desk')
  await expect(page.getByRole('heading', { name: 'Apply to sell this' })).toBeVisible()
  await expect(page.locator('section').filter({ has: page.getByRole('heading', { name: 'What you earn' }) })).toContainText('12%')
})

test('US-037 a partner is told when a product is not for them', async ({ browser }) => {
  const waiting = await newPartner({}, false)
  const page = await enter(browser, waiting.email)
  await page.goto('/partner/products/business-suite')
  await expect(page.getByRole('heading', { name: 'You cannot sell this yet' })).toBeVisible()
  await expect(page.getByText('Your account is still waiting for approval.')).toBeVisible()
  // Where the product is sold is stated, and a customer elsewhere cannot be registered.
  const product = await newProduct(), staff = await desk()
  await call('PUT', `/desk/products/${product.id}`, { productType: 'saas', countries: ['SG'], maxDiscountBps: 0, attribution: 'lead_owner', recruitment: 'approval', allowCompeting: true, allowSubPartners: true }, staff)
  const partner = await seller([product.slug])
  const other = await enter(browser, partner.email)
  await other.goto(`/partner/products/${product.slug}`)
  await expect(other.getByText('Sold in')).toBeVisible()
  await expect(lead(partner, product.slug)).rejects.toThrow(/not available to customers in BD/)
})

test('US-038 a paused product says so and takes no referrals', async ({ browser }) => {
  const product = await newProduct()
  const partner = await seller([product.slug])
  await call('PUT', `/desk/products/${product.id}/availability`, { availability: 'paused' }, await desk())
  const page = await enter(browser, partner.email)
  await page.goto(`/partner/products/${product.slug}`)
  await expect(page.getByText('This product is paused. New links and referrals are not taken.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Register lead' })).toHaveCount(0)
})

test('US-039 products are saved as favourites', async ({ browser }) => {
  const { page } = await browse(browser)
  await shelf(page, 'Route Planner').getByRole('button', { name: '♡ Save' }).click()
  await expect(shelf(page, 'Route Planner').getByRole('button', { name: '♥ Favourite' })).toBeVisible()
  await page.getByLabel('Show').selectOption('favourites'); await show(page)
  await expect(page.locator('.shelf > li')).toHaveCount(1)
})

test('US-040 products are compared side by side', async ({ browser }) => {
  const { page } = await browse(browser)
  for (const name of ['Business Suite', 'People Desk']) await shelf(page, name).getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Compare the ticked products' }).click()
  for (const row of ['Price', 'Your commission', 'Features', 'Available in', 'Can you sell it?']) await expect(page.getByRole('row').filter({ hasText: row }).first()).toBeVisible()
})

test('US-041 and US-042 campaigns show their dates and rules', async ({ browser }) => {
  const title = await campaign('business-suite', { eligibility: 'Partners in Bangladesh', specialRules: 'One offer for each customer.' })
  const { page } = await browse(browser)
  await page.goto('/partner/campaigns')
  const card = item(page, title)
  await expect(card).toContainText('days left')
  await expect(card).toContainText('Offer for new customers only.')
  await expect(card).toContainText('Partners in Bangladesh')
  await expect(card).toContainText('One offer for each customer.')
})

test('US-043 a partner asks to join a campaign and is accepted', async ({ browser }) => {
  const title = await campaign('business-suite', { needsApproval: true, maxPartners: 5 })
  const { page, partner } = await browse(browser)
  await page.goto('/partner/campaigns')
  await item(page, title).getByRole('button', { name: 'Ask to join' }).click()
  await expect(item(page, title)).toContainText('You asked to join')
  const [{ id }] = await sql(`SELECT id FROM core.campaigns WHERE title = $1`, [title])
  await call('POST', `/desk/campaigns/${id}/joins/${partner.id}`, { approve: 'yes' }, await desk())
  await page.reload()
  await expect(item(page, title)).toContainText('You have joined')
})

test('US-044 a campaign rate is shown', async ({ browser }) => {
  const title = await campaign('route-planner', { rateBps: 2500 })
  const { page } = await browse(browser)
  await page.goto('/partner/campaigns')
  await expect(item(page, title)).toContainText('Campaign rate: 25% of money received')
})

test('US-045 approved banners and graphics are made and downloaded', async ({ browser }) => {
  const { page } = await browse(browser)
  await page.goto('/partner/marketing')
  const template = page.locator('li').filter({ hasText: 'Use this template' }).first()
  await template.getByText('Use this template').click()
  await template.getByLabel('Name of your campaign').fill('Eid offer')
  await template.getByRole('button', { name: 'Start' }).click()
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download picture' }).click()])
  expect(file.suggestedFilename()).toMatch(/\.png$/)
})

test('US-046 to US-048 sales material is found, downloaded and kept current', async ({ browser }) => {
  const product = await newProduct(), staff = await desk()
  const file = (text: string) => ({ label: 'brochure.pdf', mime: 'application/pdf', data: Buffer.from(`%PDF-1.4 ${text}`).toString('base64') })
  await call('POST', `/desk/products/${product.id}/content`, { kind: 'brochure', title: 'Story brochure', file: file('one') }, staff)
  const partner = await seller([product.slug])
  const page = await enter(browser, partner.email)
  await page.goto('/partner/library')
  await page.getByLabel('Product').selectOption(product.id); await page.getByRole('button', { name: 'Search' }).last().click()
  const card = item(page, 'Story brochure')
  const [download] = await Promise.all([page.waitForEvent('download'), card.getByRole('link', { name: 'Download file' }).click()])
  expect(await download.path()).toBeTruthy()
  const [{ id }] = await sql(`SELECT id FROM core.content_items WHERE product_id = $1`, [product.id])
  await call('POST', `/desk/content/${id}/version`, { title: 'Story brochure, new prices', file: file('two') }, staff)
  await page.reload()
  await expect(item(page, 'Story brochure, new prices')).toContainText('Updated')
  await expect(item(page, 'Story brochure, new prices')).toContainText('Delete copies you saved')
  await expect(page.locator('.review > li')).toHaveCount(1)
})

test('US-049 progress against a campaign target is shown', async ({ browser }) => {
  const title = await campaign('business-suite', { targetKind: 'leads', targetCount: 3, rateBps: 3000 })
  const partner = await seller()
  await lead(partner, 'business-suite')
  const page = await enter(browser, partner.email)
  await page.goto('/partner/campaigns')
  await expect(item(page, title)).toContainText('Target: 1 of 3 referrals')
})
