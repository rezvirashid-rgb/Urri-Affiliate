import { expect, type Page, test } from '@playwright/test'
import { HIDDEN, open, shot, signIn } from './shared.ts'

test.describe.configure({ mode: 'parallel' })

/** Opens every page a person can reach by following links, looks for errors, and looks for hidden supplier names. */
async function crawl(page: Page, start: string[], secret: boolean): Promise<string[]> {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${page.url()}: ${m.text()}`) })
  const shape = (p: string) => p.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID').replace(/\?.*/, '')
  const seen = new Set<string>(), count = new Map<string, number>(), queue = [...start]
  while (queue.length) {
    const path = queue.shift()!
    if (seen.has(path) || (count.get(shape(path)) ?? 0) >= 3) continue
    seen.add(path); count.set(shape(path), (count.get(shape(path)) ?? 0) + 1)
    const reply = await page.goto(path, { waitUntil: 'load' })
    if (reply!.status() !== 200) { errors.push(`${path}: status ${reply!.status()}`); continue }
    const html = await page.content()
    if (secret) for (const name of HIDDEN) if (html.includes(name)) errors.push(`${path} reveals ${name}`)
    if (secret && /net_price|unitNetMinor|unit_net|margin_minor|supplier_minor/.test(html)) errors.push(`${path} reveals the net price`)
    if (/undefined|\[object Object\]|NaN|Invalid Date/.test(await page.locator('body').innerText())) errors.push(`${path} shows a broken value`)
    if (new URL(page.url()).pathname !== path.split('?')[0]) errors.push(`${path} opened ${page.url()}`)
    for (const a of await page.locator('a[href^="/"]').evaluateAll((all) => all.map((x) => x.getAttribute('href')!))) if (!a.startsWith('/download') && !a.endsWith('/template') && !a.startsWith('/login')) queue.push(a.split('#')[0]!)
    await page.setViewportSize({ width: 390, height: 844 })
    const wide = await page.evaluate(() => document.documentElement.scrollWidth)
    if (wide > 390) errors.push(`${path} is ${wide} wide on a phone`)
    await page.setViewportSize({ width: 1360, height: 900 })
  }
  expect(errors, errors.join('\n')).toEqual([])
  return [...seen]
}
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
