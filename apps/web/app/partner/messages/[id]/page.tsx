import Link from 'next/link'
import { Head, Thread } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

export default async function Conversation({ params }: { params: Promise<{ id: string }> }) {
  const path = `/partner/messages/${encodeURIComponent((await params).id)}`, { conversation: c, messages, mailed } = await load(path)
  const customer = c.kind === 'customer'
  return <><p><Link href="/partner/messages">All messages</Link></p><Head crumbs={[['Messages', '/partner/messages']]} title={c.subject}>{customer ? `With ${[c.contact_name, c.customer_name].filter(Boolean).join(', ')}. Our team can read and join.` : 'Between you and our team. Customers never see it.'}</Head>
    {(c.opportunity_id || c.prospect_id) && <p><Link href={c.opportunity_id ? `/partner/deals/${c.opportunity_id}` : `/partner/customers/${c.prospect_id}`}>{c.opportunity_id ? 'Open the deal' : 'Open the customer'}</Link></p>}
    {customer && !mailed && <p className="notice">This customer asked not to be emailed. They see your message only on their own page.</p>}
    <Thread messages={messages} path={path} hint={customer && mailed ? `${c.contact_name} also gets it by email.` : undefined} /></>
}
