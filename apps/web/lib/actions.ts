'use server'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { api, homeOf, refCode, SESSION } from './api.ts'
import { toBody } from './form.ts'

export interface FormState { needCode?: boolean; error?: string; done?: string; link?: string; secret?: string; text?: string; amount?: string }
/** `done` and `next` may use :id, :ref or another value from the answer. */
export interface Target { method?: 'POST' | 'PUT' | 'DELETE'; path: string; done?: string; next?: string }
/** "Chrome on Android", from the long name a browser gives itself. */
function deviceName(agent: string | null): string {
  const find = (list: Array<[RegExp, string]>) => list.find(([re]) => re.test(agent ?? ''))?.[1]
  return `${find([[/Edg/, 'Edge'], [/Firefox/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]) ?? 'A browser'} on ${find([[/iPhone|iPad/, 'iOS'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac/, 'macOS'], [/Linux/, 'Linux']]) ?? 'an unknown system'}`
}
const FAILED = 'The server cannot be reached. Try again in a moment.'
const parsed = (text: string) => { try { return text ? JSON.parse(text) : {} } catch { return {} } }

/** Sends any form to the API. The API checks who is calling and what they may do. */
export async function send(target: Target, _previous: FormState, form: FormData): Promise<FormState> {
  if (!target.path.startsWith('/')) return { error: 'Invalid request' }
  const method = target.method ?? 'POST'
  let r: Response
  try { r = await api(target.path, { method, ...(method !== 'DELETE' && { body: await toBody(form) }) }) } catch { return { error: FAILED } }
  if (r.status === 401) redirect('/login')
  const text = await r.text()
  // A gateway in front of the API can answer with a page instead of JSON.
  const body = parsed(text)
  if (!r.ok) return { error: `${body.message ?? 'Something went wrong. Please try again.'}${body.reference ? ` Reference ${body.reference}.` : ''}` }
  if (body.text !== undefined) return { text: body.text, amount: body.amount, ...(body.left !== undefined && { done: `${body.left} more today` }) }
  revalidatePath('/', 'layout')
  const fill = (s: string) => s.replace(/:([a-z]\w*)/gi, (all, key) => (body[key] === undefined ? all : String(body[key])))
  if (target.next && /^\/(?!\/)/.test(target.next)) redirect(fill(target.next))
  if (body.status === 'held') return { done: 'Held for a quick check. It will be delivered after review.' }
  if (body.status === 'needs_second') return { done: 'Sent for a second person to approve. Nothing has changed yet.' }
  if (body.status === 'waiting_approval') return { done: 'Saved. The platform checks it before it can be sent.' }
  if (body.passed !== undefined) return { done: body.passed ? `Passed with ${body.scoreBps / 100}%. Your certificate is ready.` : `You got ${body.scoreBps / 100}%. Read the lessons again and retry.` }
  if (body.contact_email) return { done: [body.contact_name, body.contact_email, body.contact_phone, body.website].filter(Boolean).join(', ') }
  if (body.accountNumber) return { done: 'This view was recorded', secret: [body.accountNumber, body.routing].filter(Boolean).join(', ') }
  if (body.url) redirect(body.url)
  return { done: fill(target.done ?? 'Saved'), link: body.customerToken ? `/pay/${body.customerToken}` : body.link, secret: body.key ?? body.secret }
}

export type SignIn = '/auth/login' | '/auth/register' | `/auth/invites/${string}`
export async function signIn(path: SignIn, _previous: FormState, form: FormData): Promise<FormState> {
  if (!/^\/auth\/(login|register|invites\/[\w-]+)$/.test(path)) return { error: 'Invalid request' }
  const input = await toBody(form) as Record<string, unknown>
  if (input.kind === 'customer') input.code = await refCode()
  // The API is called by this server, so it is told which browser is signing in.
  // A random mark for this browser, used only when the platform has switched device checks on.
  const jar = await cookies(), mark = jar.get('dm')?.value ?? crypto.randomUUID()
  jar.set('dm', mark, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== 'yes', path: '/', maxAge: 365 * 86_400 })
  const r = await api(path, { method: 'POST', body: input, device: deviceName((await headers()).get('user-agent')), mark }).catch(() => null)
  if (!r) return { error: FAILED }
  const body = await r.json()
  if (!r.ok) return { error: String(body.message), needCode: body.needCode || _previous.needCode }
  ;(await cookies()).set(SESSION, body.token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== 'yes', path: '/', maxAge: 14 * 86_400 })
  const user = await api('/auth/me').then((x) => (x.ok ? x.json() : null)).catch(() => null)
  redirect(user ? homeOf(user.kind) : '/')
}

/** Shows the person's other account, from its home page. */
export async function switchAccount(form: FormData): Promise<void> {
  await api('/auth/switch', { method: 'POST', body: { orgId: form.get('orgId') } })
  revalidatePath('/', 'layout')
  redirect('/partner')
}

export async function signOut(): Promise<void> {
  await api('/auth/logout', { method: 'POST' }).catch(() => null)
  ;(await cookies()).delete(SESSION)
  redirect('/login')
}

export async function setLanguage(form: FormData): Promise<void> {
  const language = form.get('lang') === 'bn' ? 'bn' : 'en'
  // Emails follow the same choice. The screens change even if this cannot be saved just now.
  await api('/auth/me/language', { method: 'PUT', body: { language } }).catch(() => null)
  ;(await cookies()).set('lang', language, { sameSite: 'lax', path: '/', maxAge: 365 * 86_400 })
  revalidatePath('/', 'layout')
}
