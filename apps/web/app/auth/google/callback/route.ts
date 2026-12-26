import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { api, homeOf, SESSION } from '@/lib/api.ts'
import { googleReturn } from '@/lib/google.ts'

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams, jar = await cookies()
  const state = jar.get('gs')?.value
  jar.delete({ name: 'gs', path: '/auth/google' })
  if (!state || q.get('state') !== state || !q.get('code')) redirect('/login?google=Google%20sign-in%20was%20not%20finished.')
  const r = await api('/auth/google', { method: 'POST', body: { code: q.get('code'), redirectUri: googleReturn(request) }, device: (await headers()).get('user-agent')?.slice(0, 80) })
  const body = await r.json()
  if (!r.ok) redirect(`/login?${new URLSearchParams({ google: String(body.message) })}`)
  if (body.register) redirect(`/register/partner?${new URLSearchParams({ email: body.register.email, name: body.register.name })}`)
  jar.set(SESSION, body.token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== 'yes', path: '/', maxAge: 14 * 86_400 })
  const user = await api('/auth/me').then((x) => (x.ok ? x.json() : null))
  redirect(user ? homeOf(user.kind) : '/')
}
