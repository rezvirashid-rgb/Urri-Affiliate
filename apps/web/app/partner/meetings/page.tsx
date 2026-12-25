import Link from 'next/link'
import { Book, isOpen, kindName, modeName, Move, When } from '@/components/booking.tsx'
import { Form, Field, Open } from '@/components/form.tsx'
import { Empty, Head, Status } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Meetings() {
  const { meetings, times } = await load('/partner/meetings'), next = meetings.filter(isOpen).reverse(), past = meetings.filter((m: Row) => !isOpen(m))
  const list = (rows: Row[]) => <ul className="review">{rows.map((m) => <li key={m.id}>
    <div className="title"><h3>{m.opportunity_id ? <Link href={`/partner/deals/${m.opportunity_id}`}>{m.customer_name}</Link> : m.prospect_id ? <Link href={`/partner/customers/${m.prospect_id}`}>{m.customer_name}</Link> : 'With our team'}</h3><Status v={m.status} /><small>{[kindName(m.kind), m.product_name, m.ref].filter(Boolean).join(', ')}</small></div>
    <p>{modeName(m.mode)}, <When m={m} /></p>{m.focus && <p>{m.focus}</p>}{m.outcome && <p>Result: {m.outcome}</p>}
    {isOpen(m) && <div className="moves">{m.starts_at && <Move path={`/work/demos/${m.id}/move`} m={m} kinds={times} />}{m.meeting_link && <a href={m.meeting_link} rel="noreferrer">Join</a>}{m.starts_at && <a href={`/download/work/demos/${m.id}/calendar`}>Add to calendar</a>}<Open label="Cancel"><Form to={{ path: `/work/demos/${m.id}/close`, done: 'Cancelled' }} submit="Cancel the meeting" danger><input type="hidden" name="status" value="cancelled" /><Field label="Reason" wide><input name="reason" required /></Field></Form></Open></div>}</li>)}</ul>
  return <><Head title="Meetings">Demos and calls with your customers, and your own calls with our team. To book for a customer, open the deal.</Head>
    <section><h2>Planned</h2>{next.length ? list(next) : <Empty>No meeting planned.</Empty>}<Book path="/partner/meetings" kinds={times.filter((k: Row) => k.kind !== 'setup')} label="Book a call with our team" /></section>
    {past.length > 0 && <section><h2>Earlier</h2>{list(past)}</section>}</>
}
