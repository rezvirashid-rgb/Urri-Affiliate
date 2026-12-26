import { day, Head, label, Money, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Screen({ params }: { params: Promise<{ id: string }> }) {
  const x = await load(`/desk/organizations/${encodeURIComponent((await params).id)}/screen`)
  return <><Head crumbs={[['Approvals', '/desk/approvals']]} title={`What ${x.name} sees`}>Read only. This visit is recorded and they are told.</Head>
    <section><h2>To do</h2><Table cols={['Task', 'Due']} empty="Nothing." keys={x.tasks.map((_: Row, i: number) => i)} rows={x.tasks.map((t: Row) => [t.title, day(t.due_at)])} /></section>
    <section><h2>Referrals</h2><Table cols={['Company', 'Product', 'Status', 'Registered']} empty="None." keys={x.leads.map((l: Row) => l.ref)} rows={x.leads.map((l: Row) => [<><strong>{l.company_name}</strong><small>{l.ref}</small></>, l.product_name, <Status key="s" v={l.status} />, day(l.submitted_at)])} /></section>
    <section><h2>Deals</h2><Table cols={['Customer', 'Product', 'Stage']} empty="None." keys={x.deals.map((d: Row) => d.ref)} rows={x.deals.map((d: Row) => [<><strong>{d.customer_name}</strong><small>{d.ref}</small></>, d.product_name, label(d.stage_key)])} /></section>
    <section><h2>Earnings</h2><Table cols={['Date', 'For', { label: 'Amount', num: true }, 'Status']} empty="None." keys={x.earnings.map((_: Row, i: number) => i)} rows={x.earnings.map((e: Row) => [day(e.created_at), e.explanation, <Money key="m" v={e.amount_minor} c={e.currency} />, <Status key="s" v={e.status} />])} /></section>
    <section><h2>Links</h2><Table cols={['Name', 'Product', 'State', { label: 'Visits', num: true }]} empty="None." keys={x.links.map((l: Row) => l.code)} rows={x.links.map((l: Row) => [l.campaign, l.product_name, label(l.state), l.visits])} /></section>
  </>
}
