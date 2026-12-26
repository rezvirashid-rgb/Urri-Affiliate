import { expect, type Page, test } from '@playwright/test'
import { call, day, desk, enter, newPartner, sale, seller, unique } from './helpers.ts'

test.afterEach(async ({ browser }) => { for (const context of browser.contexts()) await context.close() })

const section = (page: Page, name: string | RegExp) => page.locator('section').filter({ has: page.getByRole('heading', { name }) }).first()
const panel = (page: Page) => page.locator('details.panel[open]')
const at = async (browser: Parameters<typeof enter>[0], email: string, path: string) => { const page = await enter(browser, email); await page.goto(path); return page }
const downloads = async (page: Page, click: () => Promise<void>) => (await Promise.all([page.waitForEvent('download'), click()]))[0].suggestedFilename()

test('US-170 a partner is asked for a document and sees where to send it', async ({ browser }) => {
  const partner = await newPartner()
  await call('POST', `/desk/organizations/${partner.id}/document-requests`, { label: 'Bank statement', dueOn: day(10), note: 'Last three months' }, await desk())
  const page = await at(browser, partner.email, '/partner/account')
  await expect(section(page, 'Documents we asked for')).toContainText('Bank statement')
  await expect(page.getByRole('heading', { name: 'Identity check' })).toBeVisible()
})

test('US-171 the main screens fit a phone', async ({ browser }) => {
  const { partner } = await sale()
  const page = await enter(browser, partner.email)
  await page.setViewportSize({ width: 375, height: 740 })
  for (const path of ['/partner', '/partner/products', '/partner/leads', '/partner/earnings', '/partner/insights', '/partner/links', '/partner/account']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(1)
  }
})

test('US-172 the language is changed to Bangla and back', async ({ browser }) => {
  const partner = await seller()
  const page = await at(browser, partner.email, '/partner/profile')
  await page.getByRole('button', { name: 'বাংলা' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'bn')
  await page.goto('/partner')
  await expect(page.getByRole('heading', { name: 'আজ' })).toBeVisible()
  await page.goto('/partner/leads')
  await expect(page.getByText('আপনি যে পণ্য বিক্রি করেন')).toBeVisible()
  await page.goto('/partner/profile')
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.goto('/partner')
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
})

test('US-173 each link shows its own results', async ({ browser }) => {
  const { partner } = await sale()
  const page = await at(browser, partner.email, '/partner/links')
  await expect(page.getByText(/1 visit, 0 enquiries/).first()).toBeVisible()
})

test('US-174 many people are invited from a list', async ({ browser }) => {
  const owner = await newPartner({ accountType: 'organization' })
  const page = await at(browser, owner.email, '/partner/team')
  await page.getByText('Invite many at once').click()
  await panel(page).getByRole('textbox').fill(`${unique('a')},member\n${unique('b')},viewer`)
  await panel(page).getByRole('button', { name: 'Check the list' }).click()
  await panel(page).getByRole('button', { name: 'Send 2 invitations' }).click()
  await expect(panel(page)).toContainText('2 invitations sent')
})

test('US-175 many referrals are uploaded from a list', async ({ browser }) => {
  const partner = await seller()
  const page = await at(browser, partner.email, '/partner/leads/upload')
  const row = (name: string) => `Business Suite,${name},BD,${name}.example,Dana,dana@${name}.example,+8801712${Math.floor(100000 + Math.random() * 899999)},Stock control,yes`
  await page.getByRole('textbox').fill(`product,company,country,website,contact name,contact email,phone,requirement,consent\n${row('qorvani')}\n${row('mezzaluki')}`)
  await page.getByRole('button', { name: 'Preview' }).click()
  await page.getByRole('button', { name: 'Submit 2 referrals' }).click()
  await expect(page.getByText('2 submitted')).toBeVisible()
})

test('US-176 an organization sets a goal with a reward', async ({ browser }) => {
  const owner = await newPartner({ accountType: 'organization' })
  const page = await at(browser, owner.email, '/partner/team/incentives')
  await page.getByLabel('Name').fill('Spring push')
  await page.getByLabel('Target for each person').fill('3')
  await page.getByLabel('Reward').fill('A day off')
  await page.getByLabel('To', { exact: true }).fill(day(30))
  await page.getByRole('button', { name: 'Add incentive' }).click()
  await expect(section(page, 'Incentives').getByRole('heading', { name: 'Spring push' })).toBeVisible()
})

test('US-179 business and money history can be taken away', async ({ browser }) => {
  const { partner } = await sale()
  const page = await at(browser, partner.email, '/partner/account')
  const link = section(page, 'Take your data with you').getByRole('link').first()
  expect(await downloads(page, () => link.click())).toBeTruthy()
  await page.goto('/partner/earnings')
  expect(await downloads(page, () => page.getByRole('link', { name: 'Earnings as a spreadsheet' }).click())).toMatch(/earnings/i)
})

test('US-180 an announcement reaches partners', async ({ browser }) => {
  const partner = await newPartner(), title = `New payout day ${Date.now()}`
  await call('POST', '/desk/announcements', { title, body: 'From next month payouts run on the 5th.', audience: 'all', startsOn: day(0), endsOn: day(14) }, await desk())
  const page = await at(browser, partner.email, '/partner')
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
})
