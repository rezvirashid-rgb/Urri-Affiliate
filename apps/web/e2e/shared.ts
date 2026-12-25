import { mkdirSync } from 'node:fs'
import type { Browser, Page } from '@playwright/test'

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

