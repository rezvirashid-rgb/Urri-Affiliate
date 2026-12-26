import { expect, test } from '@playwright/test'
import { crawl, open, shot, signIn } from './shared.ts'

/** The help centre: guides, common questions and the community, for every kind of person. */
test('US-257, US-258 and US-259 help centre and community', async ({ browser }) => {
  test.setTimeout(300_000)
  const partner = await signIn(browser, 'rafi@demo.test')
  await partner.getByRole('link', { name: 'Help', exact: true }).first().click()
  await expect(partner.getByRole('heading', { name: 'Guide for sales partners' })).toBeVisible()
  await partner.getByText('Register a lead', { exact: true }).click()
  await expect(partner.getByText('Confirm the person agreed to be contacted.')).toBeVisible()
  await partner.getByLabel('Search help').fill('commission')
  await partner.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(partner.getByText('When is commission paid?')).toBeVisible()
  await expect(partner.getByText('How do I add people to my organization?')).toBeHidden()

  await partner.goto('/partner/help')
  await partner.getByText('Ask a question').click()
  await partner.getByLabel('Your question').fill('What do you bring to a first visit?')
  await partner.getByLabel('Details').fill('I want to leave something useful behind.')
  await partner.getByRole('button', { name: 'Post question' }).click()
  await expect(partner.getByRole('heading', { name: 'What do you bring to a first visit?' })).toBeVisible()
  const address = new URL(partner.url()).pathname

  const colleague = await signIn(browser, 'lumen@demo.test')
  await colleague.goto(address)
  await colleague.getByLabel('Your reply').fill('A one-page price sheet.')
  await colleague.getByRole('button', { name: 'Post reply' }).click()
  await expect(colleague.getByRole('paragraph').filter({ hasText: 'A one-page price sheet.' })).toBeVisible()

  await partner.reload()
  await partner.getByRole('button', { name: 'This solved it' }).click()
  await expect(partner.getByText('Solved it', { exact: true })).toBeVisible()

  // A post with a phone number waits for the team, who publish it from their to-do list or Community.
  await partner.goto('/partner/help')
  await partner.getByText('Ask a question').click()
  await partner.getByLabel('Your question').fill('Who can join me on a visit?')
  await partner.getByLabel('Details').fill('Ring me on 01712 345678.')
  await partner.getByRole('button', { name: 'Post question' }).click()
  await expect(partner.getByText('Waiting for a check')).toBeVisible()
  const desk = await signIn(browser, 'desk@demo.test')
  await desk.goto('/desk/community')
  await desk.getByRole('link', { name: 'Who can join me on a visit?' }).click()
  await desk.getByRole('button', { name: 'Publish' }).click()
  await expect(desk.getByText('Waiting for a check')).toBeHidden()

  const customer = await signIn(browser, 'hana@lotuscafes.example')
  await customer.goto(address)
  await expect(customer.getByText('What do you bring to a first visit?')).toBeHidden()

  const download = await partner.request.get('/download/guide/partner')
  expect(download.headers()['content-disposition']).toContain('attachment')
  expect((await partner.request.get('/download/guide/desk')).status()).toBe(404)

  const visitor = await open(browser)
  for (const [page, path, name] of [[partner, '/partner/help', 'partner'], [customer, '/my/help', 'customer'], [desk, '/desk/guide', 'desk'], [visitor, '/help', 'visitor']] as const) {
    await page.goto(path, { waitUntil: 'networkidle' })
    await shot(page, `help-${name}`)
  }
  // Only the help pages are walked here; the other tests walk the rest.
  const help = (path: string) => /help|community|\/desk\/guide/.test(path)
  await crawl(partner, ['/partner/help', address], true, help)
  await crawl(customer, ['/my/help'], true, help)
  await crawl(desk, ['/desk/guide', '/desk/community', '/desk/help'], false, help)
  await crawl(visitor, ['/help'], true, help)
})
