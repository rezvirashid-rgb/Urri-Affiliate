import 'server-only'
import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'

export const API = process.env.API_URL ?? 'http://localhost:4000'
export const PLATFORM = process.env.PLATFORM_NAME ?? 'Referral Program'
export const SESSION = 'session'
export type Row = Record<string, any>
export interface Me { name: string; orgName: string; kind: 'platform' | 'partner' | 'supplier'; role: string; orgStatus: string }

export async function api(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  const token = (await cookies()).get(SESSION)?.value
  return fetch(API + path, {
    method: init.method ?? 'GET', cache: 'no-store',
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(init.body !== undefined && { 'content-type': 'application/json' }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
}

/** Loads data for a page. Sends signed-out visitors to sign in and shows "not found" where it applies. */
export async function load<T = any>(path: string): Promise<T> {
  const r = await api(path)
  if (r.status === 401) redirect('/login')
  if (r.status === 403) redirect('/')
  if (r.status === 404 || r.status === 422) notFound()
  if (!r.ok) throw new Error(`The server could not load this page (${r.status})`)
  return r.json()
}

export async function me(): Promise<Me | null> {
  if (!(await cookies()).get(SESSION)) return null
  const r = await api('/auth/me')
  return r.ok ? r.json() : null
}
export const homeOf = (kind: string) => (kind === 'platform' ? '/desk' : `/${kind}`)
