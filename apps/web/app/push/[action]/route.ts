import { api } from '@/lib/api.ts'

/** The browser's side of alerts, passed on with the signed-in session. */
export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params
  if (!['subscribe', 'unsubscribe', 'latest'].includes(action)) return new Response('Not found', { status: 404 })
  const body = await request.json().catch(() => null)
  const r = await api(`/push/${action}`, { method: 'POST', body: { endpoint: body?.endpoint } })
  return new Response(r.status === 204 ? null : await r.text(), { status: r.status, headers: { 'content-type': 'application/json' } })
}
