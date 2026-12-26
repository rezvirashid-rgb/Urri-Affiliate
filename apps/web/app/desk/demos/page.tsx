import Link from 'next/link'
import { kindName } from '@/components/booking.tsx'
import { Demo } from '@/components/deal.tsx'
import { Empty, Head, Older } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Meetings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const page = Math.max(1, Number((await searchParams).page) || 1)
  const [demos, { team }] = await Promise.all([load<Row[]>(`/desk/demos?page=${page}`), load('/desk/home')]), open = (d: Row) => ['requested', 'scheduled', 'confirmed'].includes(d.status)
  const list = (rows: Row[]) => <ul className="review">{rows.map((d) => <Demo key={d.id} d={d} side="platform" act={open(d)} team={team} title={d.opportunity_id ? <Link href={`/desk/deals/${d.opportunity_id}`}>{d.customer_name}</Link> : d.conversation_id ? <Link href={`/desk/messages/${d.conversation_id}`}>{d.customer_name}</Link> : d.customer_name}>
    <p>{[kindName(d.kind), d.product_name, d.ref, d.contact_name, d.partner_name ? `through ${d.partner_name}` : 'direct', d.supplier_name && `supplied by ${d.supplier_name}`].filter(Boolean).join(', ')}</p></Demo>)}</ul>
  const next = demos.filter(open), past = demos.filter((d) => !open(d)).reverse()
  return <><Head title="Meetings">Everything customers and partners booked or asked for. Customers can only pick times from <Link href="/desk/demos/hours">your team&apos;s hours</Link>.</Head>
    <section><h2>Planned</h2>{next.length ? list(next) : <Empty>No meeting planned.</Empty>}</section>
    {past.length > 0 && <section><h2>Earlier</h2>{list(past)}</section>}<Older path="/desk/demos" page={page} count={demos.length} size={300} /></>
}
