import { mkdirSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { type Browser, expect, type Page } from '@playwright/test'

export const SHOTS = process.env.SHOTS ?? 'test-results/shots'
export const DEMO = 'demo-password-1'
// Every hidden supplier in the demo data, plus the one this test creates.
export const HIDDEN = ['Nimbus', 'Orbit', 'Vega ', 'Vega_', 'vegacloud', 'nimbus.test']
mkdirSync(SHOTS, { recursive: true })

export const open = async (browser: Browser) => (await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 1360, height: 900 } })).newPage()
export const signIn = async (browser: Browser, email: string) => {
  const page = await open(browser)
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(DEMO)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('heading', { name: /^(Today|Hello)/ }).first().waitFor()
  return page
}
export const row = (page: Page, text: string) => page.locator('.review > li, .shelf > li, tbody tr').filter({ hasText: text }).first()
export const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name.replace(/[^\w.-]+/g, '-')}.png`, fullPage: true })

/** Opens every page a person can reach by following links, and looks for errors, hidden supplier names, overflow and accessibility faults. */
export async function crawl(page: Page, start: string[], secret: boolean, follow: (path: string) => boolean = () => true): Promise<string[]> {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${page.url()}: ${m.text()}`) })
  const shape = (p: string) => p.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID').replace(/\?.*/, '')
  const seen = new Set<string>(), count = new Map<string, number>(), queue = [...start]
  while (queue.length) {
    const path = queue.shift()!
    if (seen.has(path) || (count.get(shape(path)) ?? 0) >= 3) continue
    seen.add(path); count.set(shape(path), (count.get(shape(path)) ?? 0) + 1)
    const reply = await page.goto(path, { waitUntil: 'networkidle' })
    if (reply!.status() !== 200) { errors.push(`${path}: status ${reply!.status()}`); continue }
    const html = await page.content()
    if (secret) for (const name of HIDDEN) if (html.includes(name)) errors.push(`${path} reveals ${name}`)
    if (secret && /net_price|unitNetMinor|unit_net|margin_minor|supplier_minor/.test(html)) errors.push(`${path} reveals the net price`)
    if (/undefined|\[object Object\]|NaN|Invalid Date/.test(await page.locator('body').innerText())) errors.push(`${path} shows a broken value`)
    if (new URL(page.url()).pathname !== path.split('?')[0]) errors.push(`${path} opened ${page.url()}`)
    for (const a of await page.locator('a[href^="/"]').evaluateAll((all) => all.map((x) => x.getAttribute('href')!))) if (!a.startsWith('/download') && !a.endsWith('/template') && !a.startsWith('/login') && follow(a)) queue.push(a.split('#')[0]!)
    for (const width of [375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const wide = await page.evaluate(() => document.documentElement.scrollWidth)
      if (wide > width) errors.push(`${path} is ${wide} wide at ${width}`)
      // The phone and the computer layouts differ, so both are checked for accessibility (WCAG 2.2 AA).
      if (width === 768 || width === 1024) continue
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      for (const v of violations) errors.push(`${path} at ${width}: ${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)
    }
    await page.setViewportSize({ width: 1360, height: 900 })
  }
  expect(errors, errors.join('\n')).toEqual([])
  return [...seen]
}
