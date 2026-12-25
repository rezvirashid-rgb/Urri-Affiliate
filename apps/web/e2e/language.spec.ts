import { expect, test } from '@playwright/test'
import { shot, signIn } from './shared.ts'

test('a partner switches the menus to Bangla and back', async ({ browser }) => {
  const page = await signIn(browser, 'lumen@demo.test')
  await page.goto('/partner/profile')
  await page.getByRole('button', { name: 'বাংলা' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'bn')
  await page.goto('/partner')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('আজ')
  await expect(page.getByRole('navigation', { name: 'প্রধান', exact: true }).getByRole('link', { name: 'পণ্য' })).toBeVisible()
  await shot(page, 'home-bangla')
  await page.goto('/partner/profile')
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
})
