import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { api } from '@/lib/api.ts'

/** Sends the team member to Google or Microsoft, remembering a random value so only their own answer is accepted. */
export async function GET(_: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params, state = crypto.randomUUID()
  const r = await api(`/desk/calendar/external/${encodeURIComponent(provider)}/url?state=${state}`)
  if (!r.ok) redirect('/desk/demos/hours?calendar=failed')
  ;(await cookies()).set('cs', state, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== 'yes', path: '/desk/calendar', maxAge: 600 })
  redirect((await r.json()).url)
}
