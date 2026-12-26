import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { Talk } from '@/components/office.tsx'
import { amountOf, Choices, day, DealFacts, Head, label, Status } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Ticket({ params }: { params: Promise<{ id: string }> }) {
  const { ticket: t, messages, team, files } = await load(`/desk/tickets/${encodeURIComponent((await params).id)}`), path = `/desk/tickets/${t.id}`
  return <><Head crumbs={[['Support', '/desk/support']]} title={t.subject}>{`${label(t.kind)} from ${t.opener}, ${t.ref}`}</Head>
    <div className="split"><div>{t.resolution && <p className="sealed pre">{t.resolution}</p>}
      <Talk messages={messages.map((m: Row) => ({ ...m, mine: m.sender_kind === 'platform' }))} path={`${path}/messages`}><label className="check wide"><input type="checkbox" name="internal:bool" /><span>Only for our team</span></label></Talk>
      {t.status !== 'resolved' && <Open label="Solve it"><Form to={{ path: `${path}/resolve`, done: 'Solved' }} submit="Mark as solved"><Field label="Decision or answer" hint="The person who asked sees this" wide><textarea name="resolution" rows={3} required /></Field></Form></Open>}</div>
      <div><DealFacts rows={[['Status', <Status key="s" v={t.status} label={t.status === 'resolved' ? 'Solved' : t.investigating_at ? 'Under investigation' : t.assignee_id ? 'Assigned' : 'Open'} />], ['Escalated', t.escalated_at && day(t.escalated_at)], ['Files', files.length > 0 && files.map((f: Row) => <a key={f.id} href={`/download/desk/files/${f.id}`}>{f.label}<br /></a>)], ['Answer due', day(t.due_at)], ['Deal', t.opportunity_id && <Link href={`/desk/deals/${t.opportunity_id}`}>{t.deal_ref}</Link>], ['Product', t.product_name], ['Partner', t.partner_name], ['Supplier', t.supplier_name], ['Amount', t.amount_minor && `${amountOf(t.amount_minor, t.currency)}, ${label(t.payable_status)}`], ['Appeals', t.appeals_ref]]} />
        <Form to={{ method: 'PUT', path, done: 'Saved' }} submit="Save"><Field label="Priority"><select name="priority" defaultValue={t.priority}><Choices from={['low', 'normal', 'high']} /></select></Field><Field label="Handled by"><select name="assigneeId" defaultValue={t.assignee_id ?? ''}><option value="">Nobody</option>{team.map((m: Row) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field></Form>
        {t.status !== 'resolved' && <Form to={{ method: 'PUT', path, done: 'Saved' }} submit={t.investigating_at ? 'Not under investigation' : 'Mark under investigation'} quiet><input type="hidden" name="investigating:bool" value={String(!t.investigating_at)} /></Form>}
        {t.opportunity_id && t.opened_by !== 'partner' && <Form to={{ method: 'PUT', path, done: 'Saved' }} submit={t.shared_with_partner ? 'Stop sharing with the partner' : 'Share with the partner'} quiet><input type="hidden" name="shareWithPartner:bool" value={String(!t.shared_with_partner)} /></Form>}</div></div></>
}
