import { expect, type Page, test } from '@playwright/test'
import { call, day, enter, noHoldingPeriod, PASSWORD, productId, sale, seller, sql, train, unique } from './helpers.ts'

test.afterEach(async ({ browser }) => { for (const context of browser.contexts()) await context.close() })

const section = (page: Page, name: string | RegExp) => page.locator('section').filter({ has: page.getByRole('heading', { name }) }).first()
const at = async (browser: Parameters<typeof enter>[0], email: string, path = '/partner/insights') => { const page = await enter(browser, email); await page.goto(path); return page }
/** An organization with two teams, and a sale brought by a member of one. */
async function organization() {
  const owner = await seller(['business-suite'], { accountType: 'organization' }), email = unique('member')
  const { link } = await call('POST', '/account/team/invites', { email, role: 'member' }, owner.token)
  const { token } = await call('POST', `/auth/invites/${link.split('/').pop()}`, { name: 'Sam Member', password: PASSWORD })
  await train(token, 'business-suite')
  await call('POST', '/partner/commitments', { productId: await productId('business-suite'), name: 'Sam Member', accept: true }, token)
  for (const name of ['North team', 'South team']) await call('POST', '/account/teams', { name, kind: 'team' }, owner.token)
  const [{ id: user }] = await sql(`SELECT id FROM core.users WHERE email = $1`, [email])
  const [{ id: team }] = await sql(`SELECT id FROM core.teams WHERE org_id = $1 AND name = 'North team'`, [owner.id])
  await call('PUT', `/account/team/${user}/group`, { teamId: team }, owner.token)
  await sale({}, { ...owner, token })
  return owner
}

test('US-151, US-152 and US-153 the funnel, channels and revenue by product', async ({ browser }) => {
  const { partner } = await sale()
  const page = await at(browser, partner.email)
  await expect(section(page, 'From click to customer')).toContainText('Click')
  await expect(section(page, 'Channels')).toContainText('Event')
  await expect(section(page, 'Deals by product')).toContainText('in sales')
})

test('US-154 an estimate of what is likely to come', async ({ browser }) => {
  const { partner } = await sale()
  const page = await at(browser, partner.email)
  await expect(section(page, 'What to expect')).toContainText('An estimate')
})

test('US-155, US-156 and US-157 the organization, its members and its teams are compared', async ({ browser }) => {
  const owner = await organization()
  const page = await at(browser, owner.email)
  await expect(section(page, 'The whole organization')).toContainText('BDT')
  for (const name of ['Sam Member', 'North team']) await expect(page.getByRole('row').filter({ hasText: name }).first()).toContainText('%')
})

test('US-158 and US-159 a chosen period is shown and exported', async ({ browser }) => {
  const owner = await organization()
  const page = await at(browser, owner.email, `/partner/insights?from=${day(-400)}&to=${day(-370)}`)
  await expect(section(page, 'Referrals over time')).toContainText('No referrals in these dates')
  await page.goto(`/partner/insights?from=${day(-30)}&to=${day(0)}`)
  await expect(section(page, 'From click to customer')).toContainText('of 2')
  for (const [name, end] of [['Download referrals as CSV', '.csv'], ['Download referrals as Excel', '.xlsx'], ['Download referrals as PDF', '.pdf']]) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: name! }).click()])
    expect(file.suggestedFilename().endsWith(end!)).toBeTruthy()
  }
})

test('US-160 earned, shared and paid amounts are reconciled', async ({ browser }) => {
  await noHoldingPeriod()
  const owner = await organization()
  const page = await at(browser, owner.email, '/partner/insights/reconciliation')
  await expect(page.getByRole('heading', { name: /reconciliation/i }).first()).toBeVisible()
  for (const word of [/Earned/i, /shar/i, /paid/i]) await expect(page.getByText(word).first()).toBeVisible()
})
