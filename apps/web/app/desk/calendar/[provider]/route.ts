import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { api } from '@/lib/api.ts'

export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params, q = new URL(request.url).searchParams, jar = await cookies()
  const state = jar.get('cs')?.value
  jar.delete({ name: 'cs', path: '/desk/calendar' })
  const ok = state && q.get('state') === state && q.get('code') && (await api(`/desk/calendar/external/${encodeURIComponent(provider)}`, { method: 'POST', body: { code: q.get('code') } })).ok
  redirect(`/desk/demos/hours?calendar=${ok ? 'connected' : 'failed'}`)
}
