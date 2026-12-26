import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { day, Empty, Head, Money, Status } from '@/components/ui.tsx'
import { active, Filters, matches, nothing } from '@/components/filters.tsx'
import { load, me, type Row } from '@/lib/api.ts'

const WAITING: Record<string, string> = { documents: 'Waiting for details or documents from you or your customer', provider: 'Waiting for supplier confirmation', checking: 'Being checked by us' }
export default async function Leads({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const [params, leads, user] = await Promise.all([searchParams, load<Row[]>('/partner/leads'), me()])
  const choices = [{ name: 'status', label: 'Status', options: [['submitted', 'Under review'], ['info_requested', 'Information asked'], ['accepted', 'Accepted'], ['rejected', 'Rejected'], ['expired', 'Expired']] as Array<[string, string]> }], on = active(params, choices)
  const shown = leads.filter((l) => matches(on.q, l.company_name, l.ref, l.contact_name, l.product_name) && (!on.status || l.status === on.status))
  const moves = user!.accountType === 'organization' && user!.can.includes('leads') && (user!.can.includes('team') || user!.role === 'leader')
  const { members = [] } = moves ? await load('/account/team') : {}
  return <><Head title="Leads">Register a lead from the page of a product you sell.</Head>
    {user!.can.includes('leads') && <p className="moves"><Link href="/partner/leads/upload">Upload many referrals from a file</Link></p>}
    {leads.length > 0 && <Filters path="/partner/leads" on={on} choices={choices} search="Company, contact or product" />}
    {leads.length > 0 && shown.length === 0 && <Empty>{nothing(on, '/partner/leads', '')}</Empty>}
    {leads.length === 0 ? <Empty>No leads yet.{user!.can.includes('leads') && <> <Link href="/partner/products">Choose a product</Link> and introduce your first customer.</>}</Empty> :
      <ul className="review">{shown.map((l) => <li key={l.id}>
        <div className="title"><h2>{l.company_name}</h2><Status v={l.status} label={l.status === 'submitted' ? 'Under review' : undefined} /><small>{l.ref}, {l.product_name}, {day(l.submitted_at)}</small></div>
        <p>{l.requirement}</p>
        <p><small>Contact: {[l.contact_name, l.contact_email, l.contact_phone].filter(Boolean).join(', ')}</small></p>
        {l.stage_key && <p>Progress: <Status v={l.stage_type} label={l.stage_type === 'won' ? 'Converted to a sale' : l.workflow.find((s: Row) => s.key === l.stage_key)?.label} /></p>}
        {l.campaign_title && <p><small>Campaign: {l.campaign_title}{l.campaign_bps ? `, ${l.campaign_bps / 100}% fixed on this referral` : ''}</small></p>}
        {l.handled_by && <p><small>Looked after by {l.handler}. Registered by {l.registrar}.</small></p>}
        {l.waiting_for && <p><strong>{WAITING[l.waiting_for]}</strong>{l.answer_due && <small> {new Date(l.answer_due) < new Date() ? `Expected by ${day(l.answer_due)}. It is taking longer than usual.` : `Expected by ${day(l.answer_due)}.`}</small>}</p>}
        {l.expected_value_minor && <p>Expected value <Money v={l.expected_value_minor} c={l.currency} /></p>}
        {l.score !== null && <p>Lead score {l.score} of 100{l.score_reasons.length > 0 && <small>. {l.score_reasons.join(', ')}</small>}</p>}
        {l.partner_message && <p><strong>From the platform:</strong> {l.partner_message}</p>}
        {l.deal_id && <p><Link href={`/partner/deals/${l.deal_id}`}>Open the deal</Link></p>}
        <p><Link href={`/partner/leads/${l.id}`}>History and attribution</Link></p>
        {!['rejected', 'expired'].includes(l.status) && <Open label="Remind me to follow up"><Form to={{ path: '/account/tasks', done: 'Reminder set. It is under Tasks.' }} submit="Set reminder"><input type="hidden" name="leadId" value={l.id} /><Field label="What to do" wide><input name="title" defaultValue={`Follow up with ${l.company_name}`} required /></Field><Field label="When (UTC)"><input name="dueAt:utc" type="datetime-local" required /></Field></Form></Open>}
        {moves && <Open label="Hand to a colleague"><Form to={{ method: 'PUT', path: `/partner/leads/${l.id}/owner`, done: 'Handed over' }} submit="Hand over"><Field label="New person" hint="Who registered it, and any share of its commission, stays as it is"><select name="userId" required>{members.filter((m: Row) => m.status === 'active' && m.id !== (l.handled_by ?? l.registered_by_id)).map((m: Row) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field></Form></Open>}
        {!['rejected', 'expired', 'lost'].includes(l.status) && l.protected_until && <small>Credited to you until {day(l.protected_until)}{new Date(l.protected_until) < new Date() ? ' (ended)' : ''}</small>}
        {l.status === 'info_requested' && <Form to={{ path: `/partner/leads/${l.id}/info`, done: 'Sent' }} submit="Send information"><Field label="More information" wide><textarea name="requirement" rows={3} required /></Field></Form>}
        {l.status === 'rejected' && <Open label="I disagree"><Form to={{ path: '/account/tickets', next: '/partner/support/:id' }} submit="Send"><input type="hidden" name="kind" value="lead_dispute" /><input type="hidden" name="leadId" value={l.id} /><input type="hidden" name="subject" value={`Lead ${l.ref}`} /><Field label="Why should we look again?" wide><textarea name="body" rows={3} required /></Field></Form></Open>}
      </li>)}</ul>}
  </>
}
