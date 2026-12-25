import Link from 'next/link'
import { Talk } from '@/components/office.tsx'
import { Head, Status } from '@/components/ui.tsx'
import { placeOf } from '@/components/portal.tsx'
import { load } from '@/lib/api.ts'

export default async function Request({ params }: { params: Promise<{ token: string; id: string }> }) {
  const p = await params, token = encodeURIComponent(p.token), path = `/portal/${token}/tickets/${encodeURIComponent(p.id)}`
  const { ticket: t, messages } = await load(path)
  return <><p><Link href={placeOf(token)}>Back to your orders</Link></p><Head title={t.subject}>{t.ref}</Head><p><Status v={t.status} label={t.status === 'resolved' ? 'Solved' : 'We are working on it'} /></p>{t.resolution && <p className="sealed">{t.resolution}</p>}<Talk messages={messages} path={`${path}/messages`} /></>
}
