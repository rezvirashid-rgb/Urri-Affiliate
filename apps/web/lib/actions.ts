'use server'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { api, homeOf, SESSION } from './api.ts'
import { toBody } from './form.ts'

export interface FormState { error?: string; done?: string; link?: string }
export interface Target { method?: 'POST' | 'PUT'; path: string; done?: string }

/** Sends any form to the API. The API checks who is calling and what they may do. */
export async function send(target: Target, _previous: FormState, form: FormData): Promise<FormState> {
  if (!target.path.startsWith('/')) return { error: 'Invalid request' }
  let r: Response
  try { r = await api(target.path, { method: target.method ?? 'POST', body: toBody(form) }) } catch { return { error: 'The server cannot be reached. Try again in a moment.' } }
  if (r.status === 401) redirect('/login')
  const text = await r.text()
  const body = text ? JSON.parse(text) : {}
  if (!r.ok) return { error: String(body.message ?? 'Something went wrong. Please try again.') }
  revalidatePath('/', 'layout')
  if (body.status === 'held') return { done: 'Held for a quick check. It will be delivered after review.' }
  if (body.contact_email) return { done: [body.contact_name, body.contact_email, body.contact_phone, body.website].filter(Boolean).join(', ') }
  return { done: target.done ?? 'Saved', link: body.customerToken ? `/pay/${body.customerToken}` : undefined }
}

export async function signIn(path: '/auth/login' | '/auth/register', _previous: FormState, form: FormData): Promise<FormState> {
  const r = await api(path, { method: 'POST', body: toBody(form) }).catch(() => null)
  if (!r) return { error: 'The server cannot be reached. Try again in a moment.' }
  const body = await r.json()
  if (!r.ok) return { error: String(body.message) }
  ;(await cookies()).set(SESSION, body.token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== 'yes', path: '/', maxAge: 14 * 86_400 })
  const user = await api('/auth/me').then((x) => (x.ok ? x.json() : null)).catch(() => null)
  redirect(user ? homeOf(user.kind) : '/')
}

export async function signOut(): Promise<void> {
  await api('/auth/logout', { method: 'POST' }).catch(() => null)
  ;(await cookies()).delete(SESSION)
  redirect('/login')
}
