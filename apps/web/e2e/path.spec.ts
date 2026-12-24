import { mkdirSync } from 'node:fs'
import { type Browser, expect, type Page, test } from '@playwright/test'

/** One complete sale through the screens: offer, listing, lead, win, payment, delivery, payout. */
const SHOTS = process.env.SHOTS ?? 'test-results/shots'
const DEMO = 'demo-password-1'
// Every hidden company in the demo data, plus the one this test creates.
const HIDDEN = ['Nimbus', 'Orbit', 'Vega ', 'Vega_', 'vegacloud', 'nimbus.test']
mkdirSync(SHOTS, { recursive: true })

const open = async (browser: Browser) => (await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 1360, height: 900 } })).newPage()
const signIn = async (browser: Browser, email: string) => {
  const page = await open(browser)
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(DEMO)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('heading', { name: 'Today' }).waitFor()
  return page
}
const row = (page: Page, text: string) => page.locator('.review > li, .shelf > li, tbody tr').filter({ hasText: text }).first()
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true })

test('a sale goes from offer to payout, and the company stays hidden', async ({ browser }) => {
  const [desk, rafi] = await Promise.all([signIn(browser, 'desk@demo.test'), signIn(browser, 'rafi@demo.test')])
  const company = await open(browser)
  await company.goto('/register?as=supplier')
  await company.getByLabel('Company name').fill('Nimbus Works')
  await company.getByLabel('Country').selectOption('SG')
  await company.getByLabel('Brand and product names').fill('NimbusDesk')
  await company.getByLabel('Your name').fill('Iris Lau')
  await company.getByLabel('Email').fill('iris@nimbus.test')
  await company.getByLabel('Password').fill(DEMO)
  await company.getByRole('button', { name: 'Create account' }).click()
  await expect(company.getByText('waiting for approval')).toBeVisible()
  await desk.goto('/desk/approvals')
  await row(desk, 'Nimbus Works').getByRole('button', { name: 'Approve account' }).click()
  await expect(row(desk, 'Nimbus Works').getByText('Active')).toBeVisible()

  // Offer
  await company.goto('/supplier/offers')
  await company.getByText('Submit an offer').click()
  await company.getByLabel('Product or service name').fill('NimbusDesk Pro')
  await company.getByLabel('Description').fill('Customer support inbox.')
  await company.getByLabel('Category').selectOption({ label: 'Business software' })
  await company.getByLabel('Customers pay').selectOption('monthly')
  await company.getByLabel('Currency').selectOption('USD')
  await company.getByLabel('Amount you receive').fill('750')
  await company.getByRole('button', { name: 'Submit offer' }).click()
  await expect(row(company, 'NimbusDesk Pro')).toContainText('Under review')

  // Listing under the platform's own name
  await desk.goto('/desk/approvals')
  await row(desk, 'NimbusDesk Pro').getByRole('button', { name: 'Approve offer' }).click()
  const offer = row(desk, 'NimbusDesk Pro')
  await offer.getByText('Create a product from this offer').click()
  await offer.getByLabel('Product name shown to partners').fill('Support Inbox')
  await offer.getByLabel('Short summary').fill('All customer questions in one shared inbox')
  await offer.getByLabel('Full description').fill('Email, chat and phone notes in one place. For teams of 3 to 50.')
  await offer.getByLabel('Selling price in USD').fill('760')
  await offer.getByLabel('Percentage', { exact: true }).fill('10')
  await offer.getByRole('button', { name: 'Create product' }).click()
  await expect(offer.getByRole('status').filter({ hasText: 'Margin too low' })).toBeVisible()
  await offer.getByLabel('Selling price in USD').fill('1000')
  await offer.getByRole('button', { name: 'Create product' }).click()
  await expect(row(desk, 'NimbusDesk Pro')).toContainText('In the catalogue')
  await desk.goto('/desk/products')
  const product = row(desk, 'Support Inbox')
  await product.locator('summary', { hasText: 'Publish' }).click()
  for (const box of await product.getByRole('checkbox').all()) if (await box.isVisible()) await box.check()
  await product.getByRole('button', { name: 'Publish product' }).click()
  await expect(product.getByText('Published')).toBeVisible()

  // The partner applies and registers a lead
  await rafi.goto('/partner/products')
  await shot(rafi, 'partner-products')
  await rafi.getByRole('link', { name: 'Support Inbox' }).click()
  await rafi.getByRole('checkbox').check()
  await rafi.getByRole('button', { name: 'Send application' }).click()
  await expect(rafi.getByText('Application sent').first()).toBeVisible()
  await desk.goto('/desk/approvals')
  await row(desk, 'Rafi Consulting for Support Inbox').getByRole('button', { name: 'Approve partner' }).click()
  await expect(row(desk, 'Rafi Consulting for Support Inbox').getByText('Approved')).toBeVisible()
  await rafi.reload()
  await rafi.getByLabel('Customer company').fill('Harbour Hotels')
  await rafi.getByLabel('Country').selectOption('GB')
  await rafi.getByLabel('Contact person').fill('Tom Reed')
  await rafi.getByLabel('Contact email').fill('tom@harbour-hotels.example')
  await rafi.getByLabel('What they need').fill('12 hotels, one support team, too many mailboxes.')
  await rafi.getByRole('checkbox').check()
  await shot(rafi, 'partner-register-lead')
  await rafi.getByRole('button', { name: 'Register lead' }).click()
  await expect(rafi.getByText('Lead registered')).toBeVisible()

  // The company answers, the desk accepts
  await company.goto('/supplier/leads')
  await row(company, 'Harbour Hotels').getByRole('button', { name: 'Send answer' }).click()
  await expect(row(company, 'Harbour Hotels').getByText('Can serve')).toBeVisible()
  await desk.goto('/desk/leads')
  await shot(desk, 'desk-leads')
  await row(desk, 'Harbour Hotels').getByRole('button', { name: 'Save decision' }).click()
  await row(desk, 'Harbour Hotels').getByRole('link', { name: 'Open the deal' }).click()
  await desk.getByRole('heading', { level: 1, name: 'Harbour Hotels' }).waitFor()

  // A message that names the company is held, edited and delivered
  await company.goto('/supplier/deals')
  await company.getByRole('link', { name: 'Harbour Hotels' }).click()
  await company.getByLabel('Message').fill('Iris from Nimbus Works here. Setup takes two days.')
  await company.getByRole('button', { name: 'Send message' }).click()
  await expect(company.getByText('Held for review')).toBeVisible()
  await rafi.goto('/partner/deals')
  await rafi.getByRole('link', { name: 'Harbour Hotels' }).click()
  await expect(rafi.getByText('No messages yet.')).toBeVisible()
  await desk.goto('/desk/messages')
  await shot(desk, 'desk-held-messages')
  const held = row(desk, 'Iris from Nimbus')
  await held.getByLabel('Message as it will be delivered').fill('Setup takes two days.')
  await held.getByRole('button', { name: 'Deliver message' }).click()
  await expect(desk.getByText('Iris from Nimbus')).toHaveCount(0)
  await rafi.reload()
  await expect(rafi.locator('.thread')).toContainText('Product Specialist')
  await expect(rafi.locator('.thread')).toContainText('Setup takes two days.')
  await rafi.getByText('Move to qualified').click()
  await rafi.getByLabel('Need and budget').fill('Budget agreed')
  await rafi.getByRole('button', { name: 'Move' }).first().click()
  await expect(rafi.locator('.track .now')).toHaveText('Qualified')

  // No refund wait, so the test can reach the payout
  await desk.goto('/desk/records')
  const rule = row(desk, 'Days to hold money after payment')
  await rule.getByText('Change').click()
  await rule.getByLabel('New value in days').fill('0')
  await rule.getByRole('button', { name: 'Save rule' }).click()
  await expect(rule).toContainText('0 days')

  // Win and payment
  await desk.goto('/desk/deals')
  await desk.getByRole('link', { name: 'Harbour Hotels' }).click()
  await desk.getByText('Confirm the win').click()
  await desk.getByLabel('Tax rate, %').first().fill('20')
  await desk.getByRole('button', { name: 'Create order' }).first().click()
  await expect(desk.locator('.track .now')).toHaveText('Won')
  await desk.getByRole('button', { name: 'Create customer link' }).click()
  const link = await desk.locator('.link-out a').getAttribute('href')
  const customer = await open(browser)
  await customer.goto(link!)
  await expect(customer.locator('tbody')).toContainText('USD 1,200.00')
  await customer.getByRole('button', { name: 'Pay now' }).click()
  await expect(customer.locator('tbody').getByText('Paid')).toBeVisible()
  await shot(customer, 'customer-order')

  // Delivery
  await company.reload()
  await company.getByRole('button', { name: 'Confirm delivery' }).click()
  await expect(company.getByText('Delivered').first()).toBeVisible()
  await shot(company, 'company-deal')

  // Payout. The timer that releases money is off in tests, so it is run once by hand.
  const api = 'http://localhost:4100'
  const { token } = await (await desk.request.post(`${api}/auth/login`, { data: { email: 'desk@demo.test', password: DEMO } })).json()
  expect((await desk.request.post(`${api}/desk/sweep`, { headers: { authorization: `Bearer ${token}` } })).ok()).toBe(true)
  await desk.goto('/desk/money')
  await expect(row(desk, 'Nimbus Works')).toContainText('USD 750.00')
  await desk.getByRole('button', { name: 'Create payouts' }).click()
  await expect(desk.getByText('Nothing is ready.')).toBeVisible()
  const payout = desk.locator('tbody tr').filter({ hasText: 'Confirm it was paid' })
  const total = await payout.count()
  expect(total).toBeGreaterThanOrEqual(2)
  for (let left = total; left > 0; left--) {
    await payout.first().getByText('Confirm it was paid').click()
    await payout.first().getByLabel('Bank reference').fill(`TT-${left}`)
    await payout.first().getByRole('button', { name: 'Confirm paid' }).click()
    await expect(payout).toHaveCount(left - 1)
  }
  await expect(desk.getByText('Does not balance')).toHaveCount(0)
  await shot(desk, 'desk-money')
  await rafi.goto('/partner/earnings')
  await expect(row(rafi, 'Harbour Hotels')).toContainText('USD 100.00')
  await expect(row(rafi, 'Harbour Hotels')).toContainText('Paid')
  await shot(rafi, 'partner-earnings')
  await company.goto('/supplier/money')
  await expect(row(company, 'Harbour Hotels')).toContainText('USD 750.00')

  // Nothing the partner, customer or public receives names a hidden company, including data embedded in the page.
  const pages = new Set(['/partner', '/partner/products', '/partner/leads', '/partner/deals', '/partner/earnings'])
  for (const list of ['/partner/products', '/partner/deals']) {
    await rafi.goto(list)
    for (const a of await rafi.locator('main a').all()) pages.add((await a.getAttribute('href'))!)
  }
  expect(pages.size).toBeGreaterThan(8)
  const check = async (page: Page, path: string) => {
    const html = await (await page.request.get(path)).text()
    expect(html.length, path).toBeGreaterThan(1000)
    for (const name of HIDDEN) expect(html, `${path} reveals ${name}`).not.toContain(name)
    expect(html, `${path} reveals the net price`).not.toMatch(/\b75000\b|USD 750\.00/)
  }
  for (const path of pages) await check(rafi, path)
  await check(customer, link!)
  await check(customer, '/')
})

test('screens for review', async ({ browser }) => {
  const visitor = await open(browser)
  await visitor.goto('/'); await shot(visitor, 'storefront')
  await visitor.goto('/register'); await shot(visitor, 'register')
  await visitor.goto('/partner'); await expect(visitor).toHaveURL(/login/)
  const [desk, rafi, company] = await Promise.all(['desk@demo.test', 'rafi@demo.test', 'orbit@demo.test'].map((e) => signIn(browser, e)))
  await shot(rafi!, 'partner-today'); await shot(desk!, 'desk-today'); await shot(company!, 'company-today')
  await rafi!.goto('/partner/deals'); await rafi!.getByRole('link', { name: /ABC/ }).click(); await rafi!.locator('.track').waitFor(); await shot(rafi!, 'partner-deal')
  await desk!.goto('/desk/deals'); await desk!.getByRole('link', { name: /ABC/ }).click(); await desk!.locator('.track').waitFor(); await shot(desk!, 'desk-deal')
  await desk!.goto('/desk/approvals'); await shot(desk!, 'desk-approvals')
  await rafi!.goto('/desk'); await expect(rafi!).not.toHaveURL(/desk/)
  for (const [page, path, name] of [[visitor, '/', 'phone-storefront'], [rafi!, '/partner/earnings', 'phone-earnings'], [rafi!, '/partner', 'phone-today'], [desk!, '/desk/money', 'phone-desk-money']] as const) {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(path)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} scrolls sideways`).toBeLessThanOrEqual(390)
    await shot(page, name)
  }
})
