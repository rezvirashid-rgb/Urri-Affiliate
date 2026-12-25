import { expect, type Page, test } from '@playwright/test'
import { row, shot, signIn } from './shared.ts'

test('a customer asks to cancel, and everyone who looks after them sees it', async ({ browser }) => {
  const [desk, lumen, hana] = await Promise.all(['desk@demo.test', 'lumen@demo.test', 'hana@lotuscafes.example'].map((email) => signIn(browser, email))) as [Page, Page, Page]
  await desk.goto('/desk/customers?q=lotus')
  await desk.getByRole('link', { name: /^Lotus/ }).click()
  await desk.getByRole('heading', { name: 'Who looks after them' }).waitFor()
  await desk.getByText('Change', { exact: true }).click()
  await desk.getByLabel('Check in').selectOption({ label: 'Every 6 months' })
  await desk.getByLabel('Next one on').fill('2030-05-02')
  await desk.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(desk.locator('.facts')).toContainText('2 May 2030')

  // One wish at a time: the open one is answered before the customer sends another.
  await hana.goto('/my')
  await hana.getByRole('link', { name: 'See the answer' }).first().click()
  await expect(hana.getByRole('heading', { name: 'People for the tenth cafe' })).toBeVisible()
  await desk.getByRole('link', { name: 'People for the tenth cafe' }).click()
  await desk.getByText('Solve it').click()
  await desk.getByLabel('Decision or answer').fill('Twelve people added from next month.')
  await desk.getByRole('button', { name: 'Mark as solved' }).click()
  await expect(desk.getByText('Solved').first()).toBeVisible()
  await hana.goto('/my')
  await hana.getByText('Change or cancel', { exact: true }).first().click()
  await hana.getByLabel('What would you like?').first().selectOption('cancel')
  await hana.getByLabel('Tell us more').first().fill('We close two cafes at the end of the year.')
  await shot(hana, 'customer-cancel')
  await hana.getByRole('button', { name: 'Send request' }).first().click()
  await expect(hana.getByText('We close two cafes')).toBeVisible()

  await desk.goto('/desk/customers?q=lotus&show=care')
  await expect(row(desk, 'Lotus')).toContainText('Asked to cancel')
  await desk.getByRole('link', { name: /^Lotus/ }).click()
  await desk.getByRole('heading', { name: 'Who looks after them' }).waitFor()
  await expect(desk.getByText('At risk')).toBeVisible()
  await shot(desk, 'desk-customer')
  await lumen.goto('/partner/customers')
  await lumen.getByRole('link', { name: /^Lotus/ }).last().click()
  await lumen.getByRole('heading', { name: 'What they have' }).waitFor()
  await expect(lumen.getByText('Asked to cancel')).toBeVisible()
  await shot(lumen, 'partner-customer')
})
