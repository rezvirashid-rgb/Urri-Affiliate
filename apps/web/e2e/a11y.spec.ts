import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { open, signIn } from './shared.ts'

/** Automated accessibility check (WCAG 2.2 AA) of the main screen of each kind of user, on a computer and a phone. */
const VISITS = [[null, ['/', '/login', '/register/partner']], ['rafi@demo.test', ['/partner', '/partner/products', '/partner/leads', '/partner/earnings']],
  ['desk@demo.test', ['/desk', '/desk/money', '/desk/products']], ['hana@lotuscafes.example', ['/my']]] as const
for (const [email, paths] of VISITS) test(`no accessibility faults for ${email ?? 'visitors'}`, async ({ browser }) => {
  const page = email ? await signIn(browser, email) : await open(browser), found: string[] = []
  for (const size of [{ width: 1360, height: 900 }, { width: 375, height: 800 }]) for (const path of paths) {
    await page.setViewportSize(size)
    await page.goto(path)
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
    for (const v of violations) found.push(`${path} at ${size.width}: ${v.id} ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)
  }
  expect(found, found.join('\n')).toEqual([])
})

test('US-219 every page carries the browser security rules', async ({ request }) => {
  for (const path of ['/', '/login', '/products', '/r/nothing-here', '/no-such-page']) {
    const headers = (await request.get(path)).headers()
    expect(headers['content-security-policy'], path).toContain("script-src 'self' 'nonce-")
    expect(headers['strict-transport-security'], path).toContain('max-age=')
    expect(headers['x-frame-options'], path).toBe('DENY')
  }
})
