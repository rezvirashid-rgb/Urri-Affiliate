import Link from 'next/link'
import { placeOf } from '@/components/portal.tsx'
import { Head, Thread } from '@/components/ui.tsx'
import { load, PLATFORM } from '@/lib/api.ts'

export default async function Conversation({ params }: { params: Promise<{ token: string; id: string }> }) {
  const p = await params, token = encodeURIComponent(p.token), path = `/portal/${token}/messages/${encodeURIComponent(p.id)}`
  const { conversation: c, messages } = await load(path)
  return <><p><Link href={placeOf(token)}>Back to your overview</Link></p><Head title={c.subject}>{c.partner_name ? `With ${c.partner_name}. ${PLATFORM} can read and join.` : `With ${PLATFORM}.`}</Head><Thread messages={messages} path={path} /></>
}
