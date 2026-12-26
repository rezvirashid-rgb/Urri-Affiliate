import Link from 'next/link'
import { every, Health, Meetings, Requests, Why } from '@/components/account.tsx'
import { Book, freeTimes } from '@/components/booking.tsx'
import { countryName, day, DealFacts, Empty, Head, Inbox, Money, Status, Table } from '@/components/ui.tsx'
import { load, PLATFORM, type Row } from '@/lib/api.ts'

export default async function Account({ params }: { params: Promise<{ id: string }> }) {
  const id = encodeURIComponent((await params).id), [p, kinds] = await Promise.all([load(`/partner/customers/${id}`), freeTimes()]), { customer: c } = p
  const main = p.orders.find((o: Row) => o.status === 'active')?.opportunity_id ?? p.deals[0].id
  return <><Head crumbs={[['Customers', '/partner/customers']]} title={c.name}>{[countryName(c.country), c.since && `your customer since ${day(c.since)}`].filter(Boolean).join(', ')}</Head>
    <div className="split"><div>
      <section><h2>What they have</h2><Table cols={['Order', 'Status', 'Next period']} empty="Nothing bought yet." keys={p.orders.map((o: Row) => o.id)} rows={p.orders.map((o: Row) => [<><Link href={`/partner/deals/${o.opportunity_id}`}>{o.product_name}</Link><small>{o.quantity} × {every(o.billing)}, {o.ref}</small></>, <Status key="s" v={o.delivered_at && o.status === 'active' ? 'delivered' : o.status} label={o.status === 'active' ? (o.delivered_at ? 'Running' : 'Being delivered') : undefined} />, o.renews_at ? day(o.renews_at) : ''])} /></section>
      <section><h2>Meetings</h2><Meetings items={p.meetings} base="/partner/deals" /><Book label="Book a check-in or visit" path={`/work/deals/${main}/bookings`} kinds={kinds} /></section>
      <section><h2>Invoices</h2><Table cols={['Invoice', 'Status', { label: 'Before tax', num: true }]} empty="No invoices yet." keys={p.invoices.map((i: Row) => i.id)} rows={p.invoices.map((i: Row) => [<>{i.ref}<small>{i.product_name}, {i.paid_at ? `paid ${day(i.paid_at)}` : `due ${day(i.due_at)}`}</small></>, <Status key="s" v={i.status} />, <Money key="m" v={i.base_minor} c={i.currency} />])} /></section>
    </div><div>
      <section><h2>How they are doing</h2>{p.health ? <><p><Health of={p.health} /></p><Why of={p.health} /></> : <Empty>You can tell once they buy something.</Empty>}</section>
      <DealFacts rows={[['Contact', c.contact_name], ['Email', c.contact_email && <a href={`mailto:${c.contact_email}`}>{c.contact_email}</a>], ['Phone', c.contact_phone], [`Looks after them at ${PLATFORM}`, c.manager], ['Next check-in', c.next_check_in && day(c.next_check_in)], ['You earned', p.earned.length > 0 ? p.earned.map((e: Row) => <span key={e.currency}><Money v={e.amount} c={e.currency} /> </span>) : null], ['Your notes', c.prospects?.length > 0 ? <Link href={`/partner/customers/${c.prospects[0]}`}>Open your own record</Link> : null]]} />
      <section><h2>Requests</h2><Requests items={p.tickets} base="/partner/support" /></section>
      <section><h2>Conversations</h2><Inbox items={p.conversations} base="/partner/messages" empty="No messages yet." /></section>
    </div></div></>
}
