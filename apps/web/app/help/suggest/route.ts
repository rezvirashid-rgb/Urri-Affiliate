import { api } from '@/lib/api.ts'

/** Answers to show while a request is being written. */
export async function GET(request: Request) {
  const u = new URL(request.url), path = u.searchParams.get('for') === 'customer' ? '/public/help' : '/help'
  const r = await api(`${path}?q=${encodeURIComponent((u.searchParams.get('q') ?? '').slice(0, 300))}`)
  return Response.json(r.ok ? await r.json() : { articles: [] })
}
