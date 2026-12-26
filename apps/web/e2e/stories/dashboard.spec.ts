import { expect, type Page, test } from '@playwright/test'
import { open } from '../shared.ts'
import { call, desk, enter, lead, seller, sql } from './helpers.ts'

test.afterEach(async ({ browser }) => { for (const context of browser.contexts()) await context.close() })

const section = (page: Page, name: string | RegExp) => page.locator('section').filter({ has: page.getByRole('heading', { name }) }).first()
/** One sale made and paid through the product's own API, with a click before it. */
async function sold(more: Record<string, unknown> = {}) {
  const partner = await seller(['business-suite'], more), staff = await desk()
  const { code } = await call('POST', '/partner/links', { productId: (await sql(`SELECT id FROM core.products WHERE slug = 'business-suite'`))[0]!.id, campaign: 'Trade fair', channel: 'Event' }, partner.token).then(async () => (await call('GET', '/partner/links', undefined, partner.token)).links[0])
  await fetch(`http://localhost:4100/public/links/${code}`)
  const first = await lead(partner, 'business-suite')
  await lead(partner, 'business-suite')
  const { dealId } = await call('POST', `/desk/leads/${first.id}/decision`, { decision: 'accepted' }, staff)
  const order = await call('POST', `/desk/deals/${dealId}/win`, { quantity: 1, taxBps: 0 }, staff)
  for (const i of (await call('GET', `/pay/${order.customerToken}`)).invoices) if (i.status === 'open') await call('POST', `/pay/${order.customerToken}/invoices/${i.id}`)
  return { partner, company: first.company }
}
const signedIn = async (browser: Parameters<typeof enter>[0], path = '/partner') => { const s = await sold(); const page = await enter(browser, s.partner.email); await page.goto(path); return { ...s, page } }

test('US-071 and US-080 the home page sums up the business and tells what happened', async ({ browser }) => {
  const { page, company } = await signedIn(browser)
  await expect(page.getByText(/1 won/).first()).toBeVisible()
  await expect(section(page, 'Your money')).toContainText('BDT')
  await expect(section(page, 'What happened')).toContainText(company)
  await page.getByRole('link', { name: /Notifications/ }).click()
  await expect(page.getByText(company).first()).toBeVisible()
})

test('US-072 and US-075 clicks, leads, sales and the conversion rate are counted', async ({ browser }) => {
  const { page } = await signedIn(browser, '/partner/insights')
  await expect(section(page, 'From click to customer')).toContainText('1 of 2, 50%')
  await expect(section(page, 'Channels').getByRole('row').filter({ hasText: 'Event' })).toContainText('1')
})

test('US-073 earnings are shown by what state they are in', async ({ browser }) => {
  const { page } = await signedIn(browser, '/partner/earnings')
  for (const state of [/Waiting|Pending|Held/i, /Ready/i, /Paid/i]) await expect(page.getByText(state).first()).toBeVisible()
  await expect(section(page, 'Every payment, explained')).toContainText('BDT')
})

test('US-074 the products that bring the most are shown', async ({ browser }) => {
  const { page } = await signedIn(browser, '/partner/insights')
  await expect(section(page, 'Deals by product')).toContainText('Business Suite')
  await expect(section(page, 'Deals by product')).toContainText('in sales')
})

test('US-076 results are followed by day, week, month or year', async ({ browser }) => {
  const { page } = await signedIn(browser, '/partner/insights')
  for (const [value, shown] of [['day', /\d{1,2} \w{3} \d{4}/], ['week', /\d{1,2} \w{3} \d{4}/], ['month', /\w{3} \d{4}/], ['year', /20\d\d/]] as const) {
    await page.getByLabel('Trend by').selectOption(value)
    await page.getByRole('button', { name: 'Show', exact: true }).first().click()
    await page.waitForURL(new RegExp(`by=${value}`))
    await expect(section(page, 'Referrals over time')).toContainText(shown)
  }
})

test('US-077 the best links and campaigns are listed', async ({ browser }) => {
  const partner = await seller(), product = (await sql(`SELECT id FROM core.products WHERE slug = 'business-suite'`))[0]!.id
  await call('POST', '/partner/links', { productId: product, campaign: 'Winter push', channel: 'Email' }, partner.token)
  const { code } = (await call('GET', '/partner/links', undefined, partner.token)).links[0]
  const visitor = await open(browser)
  await visitor.goto(`/r/${code}`)
  const form = visitor.locator('form').filter({ has: visitor.getByLabel('What do you need?') }).first()
  await form.getByLabel('Company', { exact: true }).fill('Winter Traders')
  await form.getByLabel('Country').selectOption('BD')
  await form.getByLabel('Contact person').fill('Nila')
  await form.getByLabel('Email', { exact: true }).fill('nila@wintertraders.example')
  await form.getByLabel('What do you need?').fill('Stock control')
  await form.getByRole('checkbox').last().check()
  await form.getByRole('button', { name: /Send/ }).click()
  await expect(visitor.getByText(/Thank you|received|be in touch/i).first()).toBeVisible()
  const [prospect] = await sql(`SELECT id FROM core.prospects WHERE name = 'Winter Traders' AND partner_org_id = $1`, [partner.id])
  await lead(partner, 'business-suite', 'Winter Traders', { prospectId: prospect!.id })
  const page = await enter(browser, partner.email)
  await page.goto('/partner/insights')
  await expect(section(page, 'Best links and campaigns')).toContainText('Winter push')
})

test('US-078 a partner sets a target and sees how far they are', async ({ browser }) => {
  const { page } = await signedIn(browser)
  await page.getByLabel('Referrals to register this month').fill('5')
  await page.getByRole('button', { name: 'Save target' }).click()
  await expect(section(page, 'Your target this month')).toContainText('2 of 5 referrals')
})

test('US-079 reports are downloaded', async ({ browser }) => {
  const { page } = await signedIn(browser, '/partner/insights')
  for (const [name, end] of [['Download referrals as CSV', '.csv'], ['Download referrals as Excel', '.xlsx'], ['Download referrals as PDF', '.pdf']]) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: name! }).click()])
    expect(file.suggestedFilename().endsWith(end!)).toBeTruthy()
  }
  await page.goto('/partner/earnings')
  const [earnings] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: /Earnings/ }).last().click()])
  expect(earnings.suggestedFilename()).toMatch(/earnings/i)
})
