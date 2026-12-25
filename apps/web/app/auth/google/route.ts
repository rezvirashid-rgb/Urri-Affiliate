import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { api } from '@/lib/api.ts'
import { googleReturn } from '@/lib/google.ts'

/** Sends the person to Google, remembering a random value so that only their own answer is accepted. */
export async function GET(request: Request) {
  const state = crypto.randomUUID()
  const r = await api(`/auth/google?${new URLSearchParams({ redirect: googleReturn(request), state })}`)
  const { url } = await r.json()
  if (!url) redirect('/login')
  ;(await cookies()).set('gs', state, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== 'yes', path: '/auth/google', maxAge: 600 })
  redirect(url)
}
