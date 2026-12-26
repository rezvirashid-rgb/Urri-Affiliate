import { expect, test } from '@playwright/test'
import { signIn } from './shared.ts'

test('charts and the More menu work by keyboard', async ({ browser }) => {
  const page = await signIn(browser, 'desk@demo.test')
  await page.goto('/desk', { waitUntil: 'networkidle' })
  const point = page.locator('.linechart .point').first()
  await expect(point).toBeVisible() // the page streams in; focus only what is on screen
  await point.focus()
  await expect(point.locator('.tip')).toBeVisible()
  const table = page.locator('summary', { hasText: 'Show as a table' }).first()
  await table.focus()
  await page.keyboard.press('Enter')
  await expect(table.locator('xpath=..').getByRole('table')).toBeVisible()

  await page.goto('/desk/products')
  const more = page.locator('details.more > summary').first()
  await more.focus()
  await page.keyboard.press('Enter')
  const inside = more.locator('xpath=..').locator('summary, button, a').nth(1)
  await expect(inside).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(inside).toBeFocused()
})
