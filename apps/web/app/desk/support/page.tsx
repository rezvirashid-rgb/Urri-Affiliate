import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { day, Empty, Head, label, moment, Status, Table, Older } from '@/components/ui.tsx'
import { load, search, type Row } from '@/lib/api.ts'

export default async function Support({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const q = await searchParams, page = Math.max(1, Number(q.page) || 1), { tickets, held, files } = await load(`/desk/tickets?${search(q, 'status', 'page')}`), solved = q.status === 'resolved'
  return <><Head title="Support">Requests, disputes and appeals from customers and partners.</Head>
    {held.length > 0 && <section><h2>Replies to check</h2><ul className="review">{held.map((h: Row) => <li key={h.id}><div className="title"><h3><Link href={`/desk/support/${h.ticket_id}`}>{h.ref}</Link></h3><small>{h.sender_org}, {moment(h.created_at)}</small></div>
      <Form to={{ path: `/desk/ticket-messages/${h.id}/release`, done: 'Delivered' }} submit="Deliver reply"><Field label="Reply as it will be delivered" wide><textarea name="body" rows={3} defaultValue={h.body} required /></Field></Form><Open label="Block it instead"><Form to={{ path: `/desk/ticket-messages/${h.id}/block` }} submit="Block reply" danger /></Open></li>)}</ul></section>}
    {files.length > 0 && <section><h2>Documents to check</h2><p>Look for supplier names, logos and contact details before you let the other side see them.</p><ul className="review">{files.map((f: Row) => <li key={f.id}><div className="title"><h3><a href={`/download/desk/files/${f.id}`}>{f.label}</a></h3><small>{f.org_name ?? 'Customer'}, {f.deal_id && <Link href={`/desk/deals/${f.deal_id}`}>{f.deal_ref}</Link>}, for {f.visible_to.join(' and ')}</small></div>
      <div className="inline"><Form to={{ path: `/desk/files/${f.id}/release`, done: 'Delivered' }} submit="Deliver document" /><Form to={{ path: `/desk/files/${f.id}/block`, done: 'Blocked' }} submit="Block" quiet /></div></li>)}</ul></section>}
    <section><h2>{solved ? 'Solved' : 'Open'}</h2><p><Link href={solved ? '/desk/support' : '/desk/support?status=resolved'}>{solved ? 'Show open requests' : 'Show solved requests'}</Link></p>
      {tickets.length === 0 ? <Empty>{solved ? 'Nothing solved yet.' : 'No open requests.'}</Empty> : <Table cols={['Request', 'From', 'Type', 'Priority', solved ? 'Solved' : 'Answer due', 'With']} empty="" rows={tickets.map((t: Row) => [<><Link href={`/desk/support/${t.id}`}>{t.subject}</Link><small>{t.ref}{t.deal_ref ? `, ${t.deal_ref}` : ''}</small></>, <>{t.opener}<small>{label(t.opened_by)}</small></>, label(t.kind), <Status key="p" v={t.priority === 'high' ? 'failed' : 'waiting'} label={label(t.priority)} />, solved ? day(t.resolved_at) : <span key="d" className={new Date(t.due_at) < new Date() ? 'late' : ''}>{day(t.due_at)}</span>, t.assignee ?? 'Nobody'])} />}</section><Older path="/desk/support" page={page} count={tickets.length} keep={solved ? { status: 'resolved' } : {}} /></>
}
