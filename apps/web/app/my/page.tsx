import Link from 'next/link'
import { Portal } from '@/components/portal.tsx'
import { day, Empty, Head } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Overview() {
  const [{ enquiries }, user] = await Promise.all([load('/my'), me()])
  const waiting = enquiries.filter((e: Row) => !e.deal_id)
  return <Portal token="me" top={<><Head title={`Hello, ${user!.name}`}>Your questions, quotes, orders and support in one place.</Head>
    <section><h2>Your questions</h2>{waiting.length === 0 ? <Empty>No open question. <Link href="/my/ask">Ask about a product</Link>.</Empty> : <ul className="review">{waiting.map((e: Row) => <li key={e.id}>
      <div className="title"><h3>{e.conversation_id ? <Link href={`/my/messages/${e.conversation_id}`}>{e.product_name}</Link> : e.product_name}</h3><small>{e.ref}, {day(e.created_at)}{e.wants_quote ? ', quote requested' : ''}{e.wants_demo ? ', demo requested' : ''}</small></div><p>{e.message}</p><p><small>{e.partner_name ? `${e.partner_name} will answer you.` : 'Our team will answer you.'}</small></p></li>)}</ul>}
      {!user!.emailVerified && <p><small>Orders made with {user!.email} appear here after you confirm this address.</small></p>}</section></>} />
}
