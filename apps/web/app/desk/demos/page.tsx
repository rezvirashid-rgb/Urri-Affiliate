import Link from 'next/link'
import { kindName } from '@/components/booking.tsx'
import { Demo } from '@/components/deal.tsx'
import { Empty, Head, Older } from '@/components/ui.tsx'
import { active, Filters, nothing } from '@/components/filters.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Meetings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const params = await searchParams, page = Math.max(1, Number(params.page) || 1)
  const choices = [{ name: 'status', label: 'Status', options: [['requested', 'Requested'], ['scheduled', 'Scheduled'], ['confirmed', 'Confirmed'], ['completed', 'Completed'], ['cancelled', 'Cancelled']] as Array<[string, string]> }], on = active(params, choices)
  const [demos, team] = await Promise.all([load<Row[]>(`/desk/demos?${new URLSearchParams({ ...on, page: String(page) })}`), load<Row[]>('/desk/team')]), open = (d: Row) => ['requested', 'scheduled', 'confirmed'].includes(d.status)
  const list = (rows: Row[]) => <ul className="review">{rows.map((d) => <Demo key={d.id} d={d} side="platform" act={open(d)} team={team} title={d.opportunity_id ? <Link href={`/desk/deals/${d.opportunity_id}`}>{d.customer_name}</Link> : d.conversation_id ? <Link href={`/desk/messages/${d.conversation_id}`}>{d.customer_name}</Link> : d.customer_name}>
    <p>{[kindName(d.kind), d.product_name, d.ref, d.contact_name, d.partner_name ? `through ${d.partner_name}` : 'direct', d.supplier_name && `supplied by ${d.supplier_name}`].filter(Boolean).join(', ')}</p></Demo>)}</ul>
  const next = demos.filter(open), past = demos.filter((d) => !open(d)).reverse()
  return <><Head title="Meetings">Everything customers and partners booked or asked for. Customers can only pick times from <Link href="/desk/demos/hours">your team&apos;s hours</Link>.</Head>
    <Filters path="/desk/demos" on={on} choices={choices} search="Customer, number, contact or product" />
    <section><h2>Planned</h2>{next.length ? list(next) : <Empty>{nothing(on, '/desk/demos', 'No meeting planned.')}</Empty>}</section>
    {past.length > 0 && <section><h2>Earlier</h2>{list(past)}</section>}<Older path="/desk/demos" page={page} count={demos.length} size={300} keep={on} /></>
}
