import { redirect } from 'next/navigation'
import { api } from '@/lib/api.ts'

const ID = '[\\w-]+'
const ALLOWED = [`account/files/${ID}`, 'auth/my-data', 'account/export-all', `desk/files/${ID}`, `work/demos/${ID}/calendar`, 'insights/export/[a-z-]+', 'desk/sales/export', 'desk/payout-file/(bank|wallet|iso)', `desk/organizations/${ID}/tax-certificate`, 'account/tax-certificate', `portal/${ID}/files/${ID}`, `portal/${ID}/demos/${ID}/calendar`, `public/files/${ID}`, `partner/marketing/files/${ID}`, 'public/meetings/[0-9a-f]{64}/calendar'].map((p) => new RegExp(`^${p}$`))
const KEEP = ['content-type', 'content-disposition', 'content-security-policy', 'x-content-type-options', 'cache-control']

/** Hands over a file with the visitor's own session. The API decides whether they may have it. */
export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path.join('/')
  if (!ALLOWED.some((p) => p.test(path))) return new Response('Not found', { status: 404 })
  const r = await api(`/${path}${new URL(request.url).search}`)
  if (r.status === 401) redirect('/login')
  if (!r.ok) return new Response(String((await r.json().catch(() => ({}))).message ?? 'Not found'), { status: r.status, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  return new Response(r.body, { headers: KEEP.flatMap((k) => { const v = r.headers.get(k); return v ? [[k, v] as [string, string]] : [] }) })
}
