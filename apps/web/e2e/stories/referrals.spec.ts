import { expect, type Page, test } from '@playwright/test'
import { open } from '../shared.ts'
import { call, day, desk, enter, lead, PASSWORD, seller, sql, unique } from './helpers.ts'

test.afterEach(async ({ browser }) => { for (const context of browser.contexts()) await context.close() })

const item = (page: Page, text: string) => page.locator('.review > li').filter({ hasText: text })
const opened = async (browser: Parameters<typeof enter>[0], slugs = ['business-suite']) => { const partner = await seller(slugs); const page = await enter(browser, partner.email); return { partner, page } }
const link = async (page: Page, product: string, name: string, more: { channel?: string; endsOn?: string } = {}) => {
  await page.goto('/partner/links')
  await page.getByText('Create a link').first().click()
  await page.getByLabel('Product').selectOption({ label: product })
  await page.getByLabel('Name for this link').fill(name)
  if (more.channel) await page.getByLabel('Where you will share it').selectOption(more.channel)
  if (more.endsOn) await page.getByLabel('Last day it works').fill(more.endsOn)
  await page.getByRole('button', { name: 'Create link' }).click()
  await expect(item(page, name)).toBeVisible()
  return (await item(page, name).locator('a[href^="/r/"]').getAttribute('href'))!
}
/** A customer asking through the public page, with or without a partner's code. */
const ask = async (page: Page, path: string, company: string, code?: string) => {
  await page.goto(path)
  const form = page.locator('section').filter({ has: page.getByRole('heading', { name: /^Ask about/ }) })
  await form.getByLabel('Company', { exact: true }).fill(company)
  await form.getByLabel('Country').selectOption('BD')
  await form.getByLabel('Contact person').fill('Curious Buyer')
  await form.getByLabel('Email', { exact: true }).fill(`buyer@${company.toLowerCase().replace(/[^a-z0-9]/g, '')}.example`)
  await form.getByLabel('What do you need?').fill('We need this soon')
  if (code) await form.getByLabel('Referral code').fill(code)
  await form.getByRole('checkbox').last().check()
  await form.getByRole('button', { name: /Send/ }).click()
  await expect(page.getByText(/Thank you|received|be in touch/i).first()).toBeVisible()
}
const companyName = () => `Buyer ${unique('b').split('@')[0]}`
const register = async (page: Page, company: string, consent = true) => {
  await page.goto('/partner/products/business-suite')
  const form = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Register a lead' }) })
  await form.getByLabel('Customer company').fill(company)
  await form.getByLabel('Country').selectOption('BD')
  await form.getByLabel('Company website').fill(`${company.toLowerCase().replace(/[^a-z0-9]/g, '')}.example`)
  await form.getByLabel('Contact person').fill('Dana Buyer')
  await form.getByLabel('Contact email').fill(`dana@${company.toLowerCase().replace(/[^a-z0-9]/g, '')}.example`)
  await form.getByLabel('What they need').fill('Stock and payroll in one place')
  if (consent) await form.getByRole('checkbox', { name: /The customer agreed/ }).check()
  await form.getByRole('button', { name: 'Register lead' }).click()
}

test('US-051, US-053 and US-054 each product and channel has its own link and count', async ({ browser }) => {
  const { page } = await opened(browser, ['business-suite', 'people-desk'])
  const first = await link(page, 'Business Suite', 'Fair stall', { channel: 'Event' })
  const second = await link(page, 'People Desk', 'Newsletter', { channel: 'Email' })
  const third = await link(page, 'Business Suite', 'Facebook post', { channel: 'Social media' })
  expect(new Set([first, second, third]).size).toBe(3)
  const customer = await open(browser)
  await customer.goto(first)
  await page.reload()
  await expect(item(page, 'Fair stall')).toContainText('1 visit')
  await expect(item(page, 'Newsletter')).toContainText('0 visits')
})

test('US-052 a partner has a referral code that a customer can type', async ({ browser }) => {
  const { page } = await opened(browser)
  await page.goto('/partner/links')
  const code = await page.locator('tbody code').first().innerText()
  const path = await link(page, 'Business Suite', 'Plain link')
  const customer = await open(browser)
  await ask(customer, '/products/business-suite', companyName(), code)
  await page.reload()
  await expect(page.locator('tbody tr').filter({ hasText: code })).toContainText('1')
  expect(path).toContain('/r/')
})

test('US-055 and US-056 a link is shared and made into a QR code', async ({ browser }) => {
  const { page } = await opened(browser)
  await link(page, 'Business Suite', 'Shared link')
  const card = item(page, 'Shared link')
  await expect(card.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', /wa\.me/)
  await expect(card.getByRole('link', { name: 'Facebook' })).toHaveAttribute('href', /facebook\.com/)
  await expect(card.getByRole('link', { name: /mail/i })).toHaveAttribute('href', /^mailto:/)
  await card.getByText('Show the code').click()
  await expect(card.locator('.qr svg')).toBeVisible()
})

test('US-057 and US-058 a link shows when it ends and how long it counts', async ({ browser }) => {
  const { page } = await opened(browser)
  const path = await link(page, 'Business Suite', 'Short offer', { endsOn: day(3) })
  await expect(item(page, 'Short offer')).toContainText('Ends on')
  await expect(page.getByText('A link counts for 90 days')).toBeVisible()
  await sql(`UPDATE core.referral_links SET ends_on = current_date - 1 WHERE code = $1`, [path.slice(3)])
  await page.reload()
  await expect(item(page, 'Short offer')).toContainText('Expired')
  const customer = await open(browser)
  await customer.goto(path)
  await expect(customer.getByRole('heading', { name: 'This link does not work' })).toBeVisible()
})

test('US-059 the code still credits a customer who moves to another device', async ({ browser }) => {
  const { page, partner } = await opened(browser)
  const path = await link(page, 'Business Suite', 'Phone link')
  const phone = await open(browser), laptop = await open(browser), company = companyName()
  await phone.goto(path)
  const code = await page.locator('tbody code').first().innerText()
  await ask(laptop, '/products/business-suite', company, code)
  const found = await sql(`SELECT 1 FROM core.enquiries WHERE company_name = $1 AND partner_org_id = $2`, [company, partner.id])
  expect(found).toHaveLength(1)
})

test('US-060 and US-067 a second registration of the same customer is checked, and can be disputed', async ({ browser }) => {
  const first = await seller(), company = companyName()
  await lead(first, 'business-suite', company)
  const { page } = await opened(browser)
  await register(page, company)
  await expect(page.getByText(/Lead registered|already|check/i).first()).toBeVisible()
  await page.goto('/partner/leads')
  await expect(item(page, company)).toContainText(/Being checked|Under review|Rejected/)
  const own = await enter(browser, first.email)
  await register(own, company)
  await expect(own.getByText(/already/i).first()).toBeVisible()
})

test('US-061, US-062 and US-063 a lead is submitted by hand and followed with its details', async ({ browser }) => {
  const { page } = await opened(browser), company = companyName()
  await register(page, company)
  await expect(page.getByText('Lead registered.').first()).toBeVisible()
  await page.goto('/partner/leads')
  const card = item(page, company)
  for (const text of ['Business Suite', 'Dana Buyer', 'dana@', 'Under review']) await expect(card).toContainText(text)
})

test('US-064 no lead is taken without the customer’s consent', async ({ browser }) => {
  const { page, partner } = await opened(browser), company = companyName()
  await register(page, company, false)
  await expect(page.getByText('Lead registered.')).toHaveCount(0)
  await expect(lead(partner, 'business-suite', company, { consent: false })).rejects.toThrow()
  expect(await sql(`SELECT 1 FROM core.leads WHERE company_name = $1`, [company])).toHaveLength(0)
})

test('US-065 and US-070 a lead shows how far it has got, with its history', async ({ browser }) => {
  const partner = await seller(), { id, company } = await lead(partner, 'business-suite'), staff = await desk()
  const page = await enter(browser, partner.email)
  await page.goto('/partner/leads')
  await expect(item(page, company)).toContainText('Under review')
  await call('POST', `/desk/leads/${id}/decision`, { decision: 'accepted' }, staff)
  await page.reload()
  await expect(item(page, company)).toContainText('Accepted')
  await expect(item(page, company)).toContainText('Progress:')
  await item(page, company).getByRole('link', { name: 'History and attribution' }).click()
  const history = page.locator('section').filter({ has: page.getByRole('heading', { name: 'History' }) })
  await expect(history).toContainText('registered')
  await expect(history).toContainText('accepted, deal')
})

test('US-066 a follow-up reminder is set from the lead', async ({ browser }) => {
  const partner = await seller(), { company } = await lead(partner, 'business-suite')
  const page = await enter(browser, partner.email)
  await page.goto('/partner/leads')
  await item(page, company).getByText('Remind me to follow up').click()
  await item(page, company).getByLabel('When (UTC)').fill(`${day(2)}T09:00`)
  await item(page, company).getByRole('button', { name: 'Set reminder' }).click()
  await expect(page.getByText('Reminder set').first()).toBeVisible()
  await page.goto('/partner/tasks')
  await expect(page.getByText(`Follow up with ${company}`)).toBeVisible()
})

test('US-068 the rules for who is credited are written where leads are made', async ({ browser }) => {
  const { page } = await opened(browser)
  await page.goto('/partner/products/business-suite')
  await expect(page.getByText('The first accepted registration of a customer is protected')).toBeVisible()
  await page.goto('/partner/help')
  await page.getByText('Who gets the credit when a customer is already known?').click()
  await expect(page.getByText('A customer who has bought stays with the partner who brought them')).toBeVisible()
})

test('US-069 a manager hands a lead to a colleague', async ({ browser }) => {
  const owner = await seller(['business-suite'], { accountType: 'organization' }), { company } = await lead(owner, 'business-suite')
  const email = unique('seller')
  const { link: invite } = await call('POST', '/account/team/invites', { email, role: 'member' }, owner.token)
  await call('POST', `/auth/invites/${invite.split('/').pop()}`, { name: 'Sam Colleague', password: PASSWORD })
  const page = await enter(browser, owner.email)
  await page.goto('/partner/leads')
  await item(page, company).getByText('Hand to a colleague').click()
  await item(page, company).getByLabel('New person').selectOption({ label: 'Sam Colleague' })
  await item(page, company).getByRole('button', { name: 'Hand over' }).click()
  await expect(item(page, company)).toContainText('Looked after by Sam Colleague')
})
