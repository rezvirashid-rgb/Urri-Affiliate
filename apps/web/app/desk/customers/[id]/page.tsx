import Link from 'next/link'
import { every, Health, Meetings, Requests, Why } from '@/components/account.tsx'
import { Book, freeTimes } from '@/components/booking.tsx'
import { Field, Form, Open } from '@/components/form.tsx'
import { countryName, day, DealFacts, Empty, Head, Inbox, Money, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const OFTEN: Array<[string, string]> = [['', 'No planned check-ins'], ['30', 'Every month'], ['90', 'Every 3 months'], ['180', 'Every 6 months'], ['365', 'Every year']]
const stage = (d: Row) => (d.workflow as Row[]).find((s) => s.key === d.stage_key)?.label ?? d.stage_type
export default async function Customer({ params }: { params: Promise<{ id: string }> }) {
  const id = encodeURIComponent((await params).id)
  const [p, kinds] = await Promise.all([load(`/desk/customers/${id}`), freeTimes()]), { customer: c } = p, manager = p.team.find((u: Row) => u.id === c.manager_id)
  const buying = p.orders.filter((o: Row) => o.status === 'active'), main = p.deals.find((d: Row) => d.id === buying[0]?.opportunity_id) ?? p.deals[0]
  const often = OFTEN.some(([k]) => k === String(c.check_in_days ?? '')) ? OFTEN : [...OFTEN, [String(c.check_in_days), `Every ${c.check_in_days} days`] as [string, string]]
  return <><Head crumbs={[['Customers', '/desk/customers']]} title={c.name}>{[countryName(c.country), c.domain, p.accounts.length > 0 && `has an account since ${day(p.accounts[0].created_at)}`].filter(Boolean).join(', ')}</Head>
    {p.totals.length > 0 && <div className="totals">{p.totals.map((t: Row) => <dl key={t.currency}><div className="main"><dt>You kept</dt><dd><Money v={t.profit} c={t.currency} /></dd></div><div><dt>Paid by the customer, before tax</dt><dd><Money v={(BigInt(t.price) - BigInt(t.refund)).toString()} c={t.currency} /></dd></div><div><dt>Suppliers</dt><dd><Money v={(-BigInt(t.cost)).toString()} c={t.currency} /></dd></div><div><dt>Partners</dt><dd><Money v={(-BigInt(t.commission)).toString()} c={t.currency} /></dd></div><div><dt>Payment fees</dt><dd><Money v={(-BigInt(t.fee)).toString()} c={t.currency} /></dd></div></dl>)}</div>}
    {p.totals.length > 0 && <p><Link href={`/desk/sales?customer=${c.id}`}>Every payment of this customer</Link></p>}
    <div className="split"><div>
      <section><h2>What they have</h2><Table cols={['Order', 'Status', { label: 'Price', num: true }, { label: 'You pay', num: true }]} empty="Nothing bought yet." keys={p.orders.map((o: Row) => o.id)} rows={p.orders.map((o: Row) => [<><Link href={`/desk/deals/${o.opportunity_id}`}>{o.product_name}</Link><small>{o.quantity} × {every(o.billing)}, {o.ref}</small></>,
        <><Status v={o.delivered_at && o.status === 'active' ? 'delivered' : o.status} label={o.status === 'active' ? (o.delivered_at ? 'Running' : 'To deliver') : undefined} />{o.renews_at && <small>Next period {day(o.renews_at)}</small>}{o.cancel_reason && <small>{o.cancel_reason}</small>}</>, o.base_minor && <Money v={o.base_minor} c={o.currency} />, <>{o.supplier_minor && <Money v={o.supplier_minor} c={o.currency} />}<small>{o.supplier_name}</small></>])} /></section>
      <section><h2>Deals</h2><Table cols={['Deal', 'Stage', 'Sold by']} empty="No deals yet." keys={p.deals.map((d: Row) => d.id)} rows={p.deals.map((d: Row) => [<><Link href={`/desk/deals/${d.id}`}>{d.product_name}</Link><small>{d.ref}, {day(d.created_at)}</small></>, <Status key="s" v={d.stage_type} label={stage(d)} />, d.partner_name])} />
        {p.leads.length > 0 && <p>{p.leads.map((l: Row) => `${l.product_name} (${l.ref})`).join(', ')}: <Link href="/desk/leads">see leads</Link></p>}</section>
      <section><h2>Meetings</h2><Meetings items={p.meetings} base="/desk/deals" />{main && <Book label="Book a check-in or visit" path={`/work/deals/${main.id}/bookings`} kinds={kinds} />}</section>
      <section><h2>Invoices</h2><Table cols={['Invoice', 'Status', { label: 'Total', num: true }]} empty="No invoices yet." keys={p.invoices.map((i: Row) => i.id)} rows={p.invoices.map((i: Row) => [<><Link href={`/desk/deals/${i.opportunity_id}`}>{i.ref}</Link><small>{i.paid_at ? `Paid ${day(i.paid_at)}` : `Due ${day(i.due_at)}`}</small></>, <Status key="s" v={i.status} />, <Money key="m" v={i.total_minor} c={i.currency} />])} /></section>
    </div><div>
      <section><h2>How they are doing</h2>{p.health ? <><p><Health of={p.health} /></p><Why of={p.health} /></> : <Empty>You can tell once they buy something.</Empty>}</section>
      <section><h2>Who looks after them</h2><DealFacts rows={[['Account manager', manager?.name ?? 'Nobody yet'], ['Next check-in', c.next_check_in && day(c.next_check_in)]]} />
        <Open label="Change"><Form to={{ method: 'PUT', path: `/desk/customers/${c.id}/plan`, done: 'Saved' }} submit="Save"><Field label="Account manager" hint="The customer and the partner see this name"><select name="managerId" defaultValue={c.manager_id ?? ''}><option value="">Nobody</option>{p.team.map((u: Row) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
          <Field label="Check in"><select name="checkInDays:int" defaultValue={c.check_in_days ?? ''}>{often.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field><Field label="Next one on" hint="On this day the customer gets an email to pick a time, and you get a task" wide><input name="nextCheckIn" type="date" defaultValue={c.next_check_in?.slice(0, 10) ?? ''} /></Field></Form></Open></section>
      <section><h2>People</h2><ul className="notes">{p.people.map((x: Row) => <li key={x.email}><strong>{x.name}</strong><p className="moves"><a href={`mailto:${x.email}`}>{x.email}</a>{x.phone && <a href={`tel:${x.phone.replace(/[^\d+]/g, '')}`}>{x.phone}</a>}</p></li>)}</ul></section>
      <section><h2>Requests</h2><Requests items={p.tickets} base="/desk/support" /></section>
      <section><h2>Conversations</h2><Inbox items={p.conversations} base="/desk/messages" empty="No messages yet." /></section>
    </div></div></>
}
