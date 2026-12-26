import { expect, type Page, test } from '@playwright/test'
import { call, desk, enter, sale, seller, sql } from './helpers.ts'

test.afterEach(async ({ browser }) => { for (const context of browser.contexts()) await context.close() })

const panel = (page: Page) => page.locator('details.panel[open]')
const at = async (browser: Parameters<typeof enter>[0], email: string, path: string) => { const page = await enter(browser, email); await page.goto(path); return page }
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
/** A request opened through the product's own API. */
async function ticket(kind = 'support', more: Record<string, unknown> = {}, from?: { token: string; email: string; id: string }) {
  const partner = from ?? await seller()
  const t = await call('POST', '/account/tickets', { kind, subject: `About ${kind}`, body: 'Please look at this.', priority: 'normal', ...more }, partner.token)
  return { partner, id: t.id as string }
}
const update = async (id: string, body: unknown) => call('PUT', `/desk/tickets/${id}`, body, await desk())

test('US-141, US-142 and US-145 a request is opened in a category and every message is kept', async ({ browser }) => {
  const partner = await seller()
  const page = await at(browser, partner.email, '/partner/support')
  await page.getByText('Open a request').click()
  const kinds = await panel(page).getByLabel('About').locator('option').allInnerTexts()
  for (const part of [/account/i, /product/i, /lead|brought/i, /amount/i, /payment/i, /not working/i]) expect(kinds.join(' | ')).toMatch(part)
  await panel(page).getByLabel('About').selectOption('technical')
  await panel(page).getByLabel('Subject').fill('The page does not load')
  await panel(page).getByLabel('What happened?').fill('It stays white.')
  await panel(page).getByRole('button', { name: 'Send request' }).click()
  await expect(page).toHaveURL(/support\/[0-9a-f-]+/)
  const id = page.url().split('/').pop()!
  await call('POST', `/desk/tickets/${id}/messages`, { body: 'Which browser do you use?' }, await desk())
  await page.reload()
  await expect(page.getByText('It stays white.').first()).toBeVisible()
  await expect(page.getByText('Which browser do you use?').first()).toBeVisible()
})

test('US-143 a picture is attached to a request', async ({ browser }) => {
  const { partner, id } = await ticket()
  const page = await at(browser, partner.email, `/partner/support/${id}`)
  await page.getByText('Attach a file').click()
  await panel(page).locator('input[type=file]').setInputFiles({ name: 'screen.png', mimeType: 'image/png', buffer: PNG })
  await panel(page).getByRole('button', { name: 'Attach' }).click()
  await expect(page.getByRole('link', { name: /screen/ })).toBeVisible()
})

test('US-144 the stage of a request is shown', async ({ browser }) => {
  const { partner, id } = await ticket()
  const page = await at(browser, partner.email, `/partner/support/${id}`)
  await expect(page.getByText(/Open|Assigned/).first()).toBeVisible()
  await update(id, { investigating: true })
  await page.reload()
  await expect(page.getByText('Under investigation').first()).toBeVisible()
})

test('US-146 an unsolved request is raised to a manager', async ({ browser }) => {
  const { partner, id } = await ticket()
  await sql(`UPDATE core.tickets SET due_at = now() - interval '1 day' WHERE id = $1`, [id])
  const page = await at(browser, partner.email, `/partner/support/${id}`)
  await page.getByRole('button', { name: 'Escalate to a manager' }).click()
  await expect(page.getByText(/Escalated on/)).toBeVisible()
})

test('US-147 and US-148 a referral and a payment are disputed', async ({ browser }) => {
  const { partner } = await sale()
  await ticket('attribution_dispute', {}, partner)
  await ticket('payment', {}, partner)
  const page = await at(browser, partner.email, '/partner/support')
  await expect(page.getByRole('row').filter({ hasText: 'I disagree about who brought the customer' })).toHaveCount(1)
  await expect(page.getByRole('row').filter({ hasText: 'A payment that is missing or wrong' })).toHaveCount(1)
})

test('US-149 wrong product information is reported from the product page', async ({ browser }) => {
  const partner = await seller()
  const page = await at(browser, partner.email, '/partner/products/business-suite')
  await page.getByText(/^Report a problem/).first().click()
  await panel(page).locator('textarea').fill('The price on the page is out of date.')
  await panel(page).getByRole('button', { name: /Send/ }).click()
  await expect(page).toHaveURL(/support\//)
  await expect(page.getByText('The price on the page is out of date.').first()).toBeVisible()
})

test('US-150 the decision and its reason reach the partner', async ({ browser }) => {
  const { partner, id } = await ticket('commission_dispute')
  await call('POST', `/desk/tickets/${id}/resolve`, { resolution: 'The rate agreed on the day of the referral was used.' }, await desk())
  const page = await at(browser, partner.email, `/partner/support/${id}`)
  await expect(page.getByText('Solved').first()).toBeVisible()
  await expect(page.getByText('The rate agreed on the day of the referral was used.')).toBeVisible()
  await expect(page.getByText('Appeal this decision')).toBeVisible()
})
