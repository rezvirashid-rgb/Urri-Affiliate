/** Each kind of partner person sees their own screens: a new organization (so every list is empty), its five roles, a personal account and a suspended one. */
import { Database, databaseUrls } from '@app/db'
import { expect, type Page, test } from '@playwright/test'
import { crawl, open } from './shared.ts'

const API = 'http://localhost:4100', PASSWORD = 'test-password-1'
async function call(method: string, path: string, body?: unknown, token?: string): Promise<any> {
  const r = await fetch(API + path, { method, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text}`)
  return text ? JSON.parse(text) : undefined
}
async function signedIn(browser: Parameters<typeof open>[0], email: string): Promise<Page> {
  const page = await open(browser)
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((u) => u.pathname.startsWith('/partner'))
  return page
}
/** Screens each role must be able to reach, and must not. */
const ROLES: Record<string, { sees: string[]; not: string[] }> = {
  owner: { sees: ['/partner/insights', '/partner/insights/reconciliation', '/partner/team', '/partner/team/roles', '/partner/team/history', '/partner/earnings', '/partner/shares', '/partner/products', '/partner/leads'], not: [] },
  admin: { sees: ['/partner/team', '/partner/team/roles', '/partner/team/history', '/partner/earnings', '/partner/shares'], not: [] },
  leader: { sees: ['/partner/team', '/partner/leads', '/partner/insights', '/partner/shares'], not: ['/partner/earnings'] },
  member: { sees: ['/partner/products', '/partner/leads', '/partner/links', '/partner/shares'], not: ['/partner/earnings', '/partner/team', '/partner/insights'] },
  finance: { sees: ['/partner/earnings', '/partner/insights', '/partner/insights/reconciliation', '/partner/shares'], not: ['/partner/products', '/partner/leads', '/partner/team'] },
  viewer: { sees: ['/partner/leads', '/partner/insights'], not: ['/partner/products', '/partner/earnings', '/partner/team', '/partner/shares'] },
}

test('each role of a new organization, a personal account, and a suspended account', async ({ browser }) => {
  test.setTimeout(900_000)
  const db = new Database(databaseUrls('partner_platform_e2e').admin)
  const desk = (await call('POST', '/auth/login', { email: 'desk@demo.test', password: 'demo-password-1' })).token
  const register = async (email: string, over: Record<string, unknown>) => {
    const { token } = await call('POST', '/auth/register', { kind: 'partner', acceptTerms: true, country: 'US', mobile: '+1 555 0100', name: 'Test Person', email, password: PASSWORD, ...over })
    const { rows: [{ id }] } = await db.pool.query('SELECT m.org_id AS id FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE u.email = $1', [email])
    await call('POST', `/desk/organizations/${id}/approve`, undefined, desk)
    return { token, id: id as string }
  }
  const owner = await register('owner@roles.test', { accountType: 'organization', orgName: 'Roles Ltd' })
  // The free plan allows five people, and there are six roles.
  await db.pool.query(`UPDATE core.plans SET max_team = NULL WHERE kind = 'partner' AND is_default`)
  for (const role of Object.keys(ROLES).slice(1)) {
    await call('POST', '/account/team/invites', { email: `${role}@roles.test`, role }, owner.token)
    const { rows: [{ body }] } = await db.pool.query('SELECT body FROM core.outbox WHERE recipient = $1 ORDER BY created_at DESC LIMIT 1', [`${role}@roles.test`])
    await call('POST', `/auth/invites/${/\/join\/([\w-]+)/.exec(body)![1]}`, { name: `The ${role}`, password: PASSWORD })
  }

  for (const [role, { sees, not }] of Object.entries(ROLES)) {
    const page = await signedIn(browser, `${role}@roles.test`)
    const seen = await test.step(role, () => crawl(page, ['/partner'], true))
    console.log(role, 'ok', seen.length)
    for (const path of sees) expect(seen, `${role} reaches ${path}`).toContain(path)
    for (const path of not) expect(seen, `${role} has no link to ${path}`).not.toContain(path)
    await page.context().close()
  }

  await register('solo@roles.test', { accountType: 'individual' })
  const solo = await signedIn(browser, 'solo@roles.test')
  expect(await crawl(solo, ['/partner'], true)).not.toContain('/partner/team')

  await call('POST', `/desk/organizations/${owner.id}/suspend`, { reason: 'A check of the suspended screens' }, desk)
  const stopped = await signedIn(browser, 'owner@roles.test')
  await expect(stopped.getByText('A check of the suspended screens')).toBeVisible()
  await crawl(stopped, ['/partner'], true)
  await db.close()
})

test('menus and side panels work from the keyboard', async ({ browser }) => {
  const page = await open(browser)
  await page.goto('/login')
  await page.getByLabel('Email').fill('rafi@demo.test')
  await page.getByLabel('Password').fill('demo-password-1')
  await page.getByLabel('Password').press('Enter')
  await page.getByRole('heading', { name: /^(Today|Hello)/ }).first().waitFor()
  await page.goto('/partner/links')
  const opener = page.locator('summary', { hasText: 'Create a link' })
  for (let i = 0; i < 200 && !(await opener.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(opener).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Create a link' })).toBeVisible()
  await expect(page.getByLabel('Product')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Create a link' })).toBeHidden()
  await expect(opener).toBeFocused()
})
