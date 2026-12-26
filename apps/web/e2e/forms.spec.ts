import { expect, test } from '@playwright/test'
import { signIn } from './shared.ts'

test('a refused form points at the field, and a long one warns before it is left', async ({ browser }) => {
  const page = await signIn(browser, 'desk@demo.test')
  await page.goto('/desk/leads')
  await page.locator('summary', { hasText: 'Add your own customer' }).click()
  const form = page.getByRole('dialog', { name: 'Add your own customer' })
  // Spaces pass the browser's own check, so the refusal comes from the server.
  await form.getByLabel('Company').fill('   ')
  await form.getByLabel('Country').selectOption('BD')
  await form.getByLabel('Contact person').fill('Dana Buyer')
  await form.getByLabel('Email').fill('dana@forms.example')
  await form.getByLabel('What do they need?').fill('Accounts for two branches')
  await form.getByLabel('The customer agreed to be contacted.').check()
  await form.getByRole('button', { name: 'Open a direct deal' }).click()
  await expect(form.getByLabel('Company')).toHaveAttribute('aria-invalid', 'true')
  await expect(form.locator('.field-error')).toBeVisible()
  await expect(form.getByLabel('Company')).toBeFocused()
  await form.getByLabel('Company').fill('Forms Ltd')
  await expect(form.locator('.field-error')).toHaveCount(0)

  await form.getByRole('button', { name: 'Close' }).click()
  let asked = ''
  page.once('dialog', (d) => { asked = d.message(); void d.dismiss() })
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click()
  await expect.poll(() => asked).toContain('has not been saved')
  await expect(page).toHaveURL(/\/desk\/leads/)
})
