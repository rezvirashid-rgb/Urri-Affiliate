import { api } from '@/lib/api.ts'

/** Where a payment gateway sends the customer, and its own notices. The API then asks the gateway what really happened. */
async function answer(request: Request, attempt: string) {
  const seen: Record<string, string> = Object.fromEntries(new URL(request.url).searchParams)
  if (request.method === 'POST' && /form/.test(request.headers.get('content-type') ?? '')) for (const [k, v] of await request.formData()) if (typeof v === 'string') seen[k] = v.slice(0, 2000)
  const r = await api(`/payments/${encodeURIComponent(attempt)}`, { method: 'POST', body: seen })
  if (!r.ok) return new Response('This payment could not be found. If money left your account, contact us.', { status: 404 })
  const { result, back } = await r.json()
  return new Response(null, { status: 303, headers: { location: `${back}${back.includes('?') ? '&' : '?'}payment=${result === 'not_paid' ? 'not_paid' : 'received'}` } })
}
type Context = { params: Promise<{ attempt: string }> }
export const GET = async (request: Request, { params }: Context) => answer(request, (await params).attempt)
export const POST = GET
