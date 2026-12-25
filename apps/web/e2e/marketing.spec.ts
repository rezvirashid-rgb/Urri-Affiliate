import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { open, shot, signIn } from './shared.ts'

test('a partner makes a co-branded post from a template and sees what it brings', async ({ browser }) => {
  const [desk, lumen] = await Promise.all([signIn(browser, 'desk@demo.test'), signIn(browser, 'lumen@demo.test')])
  await desk.goto('/desk/marketing')
  await desk.getByText('Add a template').click()
  await desk.getByLabel('Name', { exact: false }).first().fill('Shift plans')
  await desk.getByLabel('For which product?').selectOption({ label: 'People Desk' })
  await desk.getByLabel('Layout').selectOption('picture')
  await desk.locator('input[name="picture:file"]').setInputFiles('e2e/shop.jpg')
  await desk.getByLabel('Headline').fill('Shift plans your team can read')
  await shot(desk, 'template-form')
  await desk.getByRole('button', { name: 'Publish template' }).click()
  await expect(desk.getByRole('heading', { name: 'Shift plans' })).toBeVisible()

  await lumen.goto('/partner/library?q=shift+plans')
  await lumen.getByRole('link', { name: 'Shift plans' }).click()
  const card = lumen.locator('.pieces > li', { hasText: 'Shift plans' })
  await card.getByText('Use this template').click()
  await card.getByLabel('Name of your campaign').fill('Cafes in January')
  await card.getByRole('button', { name: 'Start' }).click()
  await expect(lumen.getByRole('heading', { name: 'Cafes in January' })).toBeVisible()
  await lumen.getByLabel('Headline').fill('Know who works on Friday')
  await lumen.getByLabel('Caption for the post').fill('Shift plans without the phone calls.')
  await expect(lumen.getByText('changes that are not saved')).toBeVisible()
  await lumen.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(lumen.getByText('changes that are not saved')).toHaveCount(0)
  await expect(lumen.locator('canvas[data-ready]')).toBeVisible()
  await shot(lumen, 'studio')

  const get = async (name: string, to: string) => { const [d] = await Promise.all([lumen.waitForEvent('download'), lumen.getByRole('button', { name }).click()]); await d.saveAs(`test-results/shots/${to}`); return readFile(`test-results/shots/${to}`) }
  const png = await get('Download picture', 'post.png')
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1080])
  expect((await get('Download PDF', 'post.pdf')).subarray(0, 5).toString()).toBe('%PDF-')
  expect(await lumen.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')).toContain(encodeURIComponent('Shift plans without the phone calls.'))

  // Someone follows the link. The page repeats the promise, and the partner sees the visit.
  const visitor = await open(browser), link = await lumen.locator('a[href*="/r/"]').first().getAttribute('href')
  await visitor.goto(link!)
  await expect(visitor.getByRole('heading', { name: 'Know who works on Friday' })).toBeVisible()
  await lumen.reload()
  await expect(lumen.getByText('1 visit, 0 enquiries')).toBeVisible()
})
