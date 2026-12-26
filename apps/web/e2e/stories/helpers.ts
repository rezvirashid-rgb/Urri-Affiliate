import { type Browser, expect, type Page } from '@playwright/test'
import pg from 'pg'
import { databaseUrls } from '@app/db'
import { DEMO, open } from '../shared.ts'

const API = 'http://localhost:4100'
export const PASSWORD = 'story-password-1'
let n = 0
/** Addresses that no other story uses, so each one can run on its own. */
export const unique = (name: string) => `${name}-${Date.now().toString(36)}-${++n}@story.example`

export async function sql<T = Record<string, any>>(text: string, values: unknown[] = []): Promise<T[]> {
  const db = new pg.Client({ connectionString: databaseUrls('partner_platform_e2e').admin })
  await db.connect()
  try { return (await db.query(text, values)).rows as T[] } finally { await db.end() }
}
/** The newest email to an address. Nothing is really sent in tests, so it waits in the outbox. */
export const lastMail = async (to: string) => (await sql<{ subject: string; body: string }>(`SELECT subject, body FROM core.outbox WHERE channel = 'email' AND lower(recipient) = lower($1) ORDER BY created_at DESC LIMIT 1`, [to]))[0]
/** The newest email that carries a link of one kind. */
export const mailWith = async (to: string, path: string) => (await sql<{ subject: string; body: string }>(`SELECT subject, body FROM core.outbox WHERE channel = 'email' AND lower(recipient) = lower($1) AND body LIKE $2 ORDER BY created_at DESC LIMIT 1`, [to, `%/${path}%`]))[0]
export const linkIn = (mail: { body: string } | undefined, path: string) => new RegExp(`/${path}/[\\w-]+`).exec(mail!.body)![0]

export async function call(method: string, path: string, body?: unknown, token?: string) {
  const r = await fetch(API + path, { method, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? JSON.parse(text) : {}
}
export const desk = async () => (await call('POST', '/auth/login', { email: 'desk@demo.test', password: DEMO })).token as string

/** A partner made ready through the product's own API, for stories that start after joining. */
export async function newPartner(more: Record<string, unknown> = {}, approve = true) {
  const email = unique('partner'), organization = more.accountType === 'organization'
  const { token } = await call('POST', '/auth/register', { kind: 'partner', accountType: 'individual', acceptTerms: true, country: 'BD', name: 'Story Person', email, password: PASSWORD, ...(organization && { orgName: `Story Company ${++n}` }), ...more })
  const [{ org_id: id }] = await sql<{ org_id: string }>(`SELECT m.org_id FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE u.email = $1`, [email])
  if (approve) await call('POST', `/desk/organizations/${id}/approve`, undefined, await desk())
  return { email, id, token: token as string }
}

export async function enter(browser: Browser, email: string, password = PASSWORD): Promise<Page> {
  const page = await open(browser)
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: /^(Today|Hello)/ }).first()).toBeVisible()
  return page
}
