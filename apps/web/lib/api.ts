import 'server-only'
import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'

export const API = process.env.API_URL ?? 'http://localhost:4000'
export const PLATFORM = process.env.PLATFORM_NAME ?? 'Referral Program'
export const SESSION = 'session'
export type Row = Record<string, any>
export interface Me { id: string; email: string; phone: string | null; notifyEmail: boolean; emailVerified: boolean; phoneVerified?: boolean; smsReady?: boolean; whatsappReady?: boolean; whatsapp?: boolean; setUpTwoStep: boolean; unread: number; statusReason?: string; reactivationAskedAt?: string; closeAskedAt?: string; orgId: string; accountType: 'individual' | 'organization'; address?: string; dateOfBirth?: string; accounts: Array<{ orgId: string; name: string; accountType: string; role: string }>; can: string[]; name: string; orgName: string; kind: 'platform' | 'partner' | 'customer'; role: string; orgStatus: string }

export async function api(path: string, init: { method?: string; body?: unknown; device?: string; mark?: string } = {}): Promise<Response> {
  const token = (await cookies()).get(SESSION)?.value
  // Quote acceptance and limits need the visitor's own address, not this server's.
  const from = (await headers()).get('x-forwarded-for')
  return fetch(API + path, {
    method: init.method ?? 'GET', cache: 'no-store',
    headers: { ...(from && { 'x-forwarded-for': from }), ...(init.device && { 'x-device': init.device }), ...(init.mark && { 'x-device-mark': init.mark }), ...(token && { authorization: `Bearer ${token}` }), ...(init.body !== undefined && { 'content-type': 'application/json' }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
}

/** Loads data for a page. Sends signed-out visitors to sign in and shows "not found" where it applies. */
export async function load<T = any>(path: string): Promise<T> {
  // Next.js hides an error's words from the browser but keeps its digest, so the digest carries what may be shown.
  const r = await api(path).catch(() => { throw Object.assign(new Error('The server cannot be reached'), { digest: 'OFFLINE' }) })
  if (r.status === 401) redirect('/login')
  if (r.status === 403) {
    const body = await r.json().catch(() => ({}))
    redirect(body.setUpTwoStep ? '/secure' : `/no-access?why=${encodeURIComponent(String(body.message ?? ''))}`)
  }
  if (r.status === 404 || r.status === 422) notFound()
  if (!r.ok) {
    const { reference } = await r.json().catch(() => ({}))
    throw Object.assign(new Error(`The server could not load ${path} (${r.status}${reference ? `, reference ${reference}` : ''})`), reference && { digest: `REF-${reference}` })
  }
  return r.json()
}

/** Search words from the address bar, ready to pass on. */
export const search = (q: Record<string, string | string[] | undefined>, ...keys: string[]) => new URLSearchParams(keys.flatMap((k) => (typeof q[k] === 'string' && q[k] ? [[k, q[k]] as [string, string]] : []))).toString()

export const me = cache(async (): Promise<Me | null> => {
  if (!(await cookies()).get(SESSION)) return null
  const r = await api('/auth/me')
  return r.ok ? r.json() : null
})
export const homeOf = (kind: string) => ({ platform: '/desk', customer: '/my' }[kind] ?? `/${kind}`)
/** The referral link this visitor came through, if any. */
export const refCode = async () => (await cookies()).get('ref')?.value
/** The address visitors use, for links that leave the platform. */
export async function siteUrl(): Promise<string> {
  const h = await headers()
  return process.env.APP_URL?.replace(/\/$/, '') ?? `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('host')}`
}
