import { expect, type Page, test } from '@playwright/test'
import { crawl, open, shot, signIn } from './shared.ts'

test.describe.configure({ mode: 'parallel' })
// Every screen is checked at three widths and for accessibility, which takes a while.
test.setTimeout(420_000)

const ROLES = [['rafi@demo.test', '/partner', true], ['lumen@demo.test', '/partner', true], ['hana@lotuscafes.example', '/my', true], ['desk@demo.test', '/desk', false]] as const
for (const [email, home, secret] of ROLES) test(`every screen opens for ${email}`, async ({ browser }) => {
  const seen = await crawl(await signIn(browser, email), [home], secret)
  expect(seen.length).toBeGreaterThan(home === '/my' ? 12 : 20)
})
test('every public screen opens', async ({ browser }) => {
  await crawl(await open(browser), ['/', '/sell', '/partners', '/register', '/register/partner', '/login', '/forgot'], true)
})

test('screens for review', async ({ browser }) => {
  const visitor = await open(browser)
  await visitor.goto('/partner'); await expect(visitor).toHaveURL(/login/)
  const [desk, rafi, lumen, hana] = await Promise.all(['desk@demo.test', 'rafi@demo.test', 'lumen@demo.test', 'hana@lotuscafes.example'].map((e) => signIn(browser, e))) as [Page, Page, Page, Page]
  await rafi.goto('/desk'); await expect(rafi).not.toHaveURL(/desk/)
  const views: Array<[Page, string, string[]]> = [
    [visitor, '', ['/', '/products/people-desk', '/compare?with=people-desk,business-suite', '/partners', '/sell', '/register', '/register/partner']],
    [hana, '/my', ['', '/ask', '/saved', '/company']],
    [rafi, '/partner', ['', '/customers', '/training', '/insights', '/account', '/tasks', '/meetings', '/library', '/marketing']], [lumen, '/partner', ['/team', '/earnings', '/support']],
    [desk, '/desk', ['', '/approvals', '/products', '/products/new', '/products/import', '/suppliers', '/content', '/enquiries', '/quotes', '/support', '/insights', '/admin', '/money', '/sales', '/demos', '/demos/hours', '/marketing', '/customers']],
  ]
  await Promise.all(views.map(async ([page, base, paths]) => { for (const p of paths) { await page.goto(base + p || '/'); await shot(page, `view${(base + p || '/home').replace(/\//g, '-')}`) } }))
  await desk.goto('/desk/products'); await desk.getByRole('link', { name: 'People Desk' }).click(); await desk.getByRole('heading', { name: 'Selling rules' }).waitFor(); await shot(desk, 'view-desk-product')
  await desk.goto('/desk/suppliers'); await desk.getByRole('link', { name: 'Orbit' }).click(); await desk.getByRole('heading', { name: 'What you buy' }).waitFor(); await shot(desk, 'view-desk-supplier')
  await rafi.goto('/partner/deals'); await rafi.getByRole('link', { name: /ABC/ }).click(); await rafi.locator('.track').waitFor(); await shot(rafi, 'view-partner-deal')
  await desk.goto('/desk/deals'); await desk.getByRole('link', { name: /Lotus/ }).click(); await desk.locator('.track').waitFor(); await shot(desk, 'view-desk-deal')
  for (const [page, path] of [[visitor, '/'], [visitor, '/products/people-desk'], [hana, '/my'], [desk, '/desk/demos/hours'], [rafi, '/partner/library'], [rafi, '/partner/marketing'], [rafi, '/partner'], [rafi, '/partner/customers'], [rafi, '/partner/insights'], [desk, '/desk/money'], [desk, '/desk/products/new'], [desk, '/desk/suppliers'], [desk, '/desk/sales']] as const) {
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(path); await shot(page, `phone${path.replace(/\//g, '-')}`)
  }
})
