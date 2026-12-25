import { day, Head, Status } from '@/components/ui.tsx'
import { api } from '@/lib/api.ts'

/** Public: a customer checks a seller's certificate by its code. */
export default async function Certificate({ params }: { params: Promise<{ ref: string }> }) {
  const res = await api(`/public/certificates/${encodeURIComponent((await params).ref)}`)
  if (!res.ok) return <main className="inside"><Head title="Certificate not found">Check the code and try again.</Head></main>
  const c = await res.json()
  return <main className="inside"><Head title="Training certificate">{c.ref}</Head>
    <p><Status v={c.valid ? 'completed' : 'failed'} label={c.valid ? 'Valid today' : 'Not valid: expired or withdrawn'} /></p>
    <p><strong>{c.person}</strong> of {c.partner} passed “{c.title}” (version {c.version}) on {day(c.taken_at)}.{c.expires_at && ` Valid until ${day(c.expires_at)}.`}</p>
    <p className="muted">To keep a copy, print this page or save it as PDF from your browser.</p></main>
}
