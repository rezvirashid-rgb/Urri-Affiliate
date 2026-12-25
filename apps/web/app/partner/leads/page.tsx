import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { day, Empty, Head, Money, Status } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

const WAITING: Record<string, string> = { documents: 'Waiting for details or documents from you or your customer', provider: 'Waiting for supplier confirmation', checking: 'Being checked by us' }
export default async function Leads() {
  const [leads, user] = await Promise.all([load<Row[]>('/partner/leads'), me()])
  return <><Head title="Leads">Register a lead from the page of a product you sell.</Head>
    {leads.length === 0 ? <Empty>No leads yet.{user!.can.includes('leads') && <> <Link href="/partner/products">Choose a product</Link> and introduce your first customer.</>}</Empty> :
      <ul className="review">{leads.map((l) => <li key={l.id}>
        <div className="title"><h2>{l.company_name}</h2><Status v={l.status} label={l.status === 'submitted' ? 'Under review' : undefined} /><small>{l.ref}, {l.product_name}, {day(l.submitted_at)}</small></div>
        <p>{l.requirement}</p>
        {l.waiting_for && <p><strong>{WAITING[l.waiting_for]}</strong>{l.answer_due && <small> {new Date(l.answer_due) < new Date() ? `Expected by ${day(l.answer_due)}. It is taking longer than usual.` : `Expected by ${day(l.answer_due)}.`}</small>}</p>}
        {l.expected_value_minor && <p>Expected value <Money v={l.expected_value_minor} c={l.currency} /></p>}
        {l.score !== null && <p>Lead score {l.score} of 100{l.score_reasons.length > 0 && <small>. {l.score_reasons.join(', ')}</small>}</p>}
        {l.partner_message && <p><strong>From the platform:</strong> {l.partner_message}</p>}
        {l.deal_id && <p><Link href={`/partner/deals/${l.deal_id}`}>Open the deal</Link></p>}
        <p><Link href={`/partner/leads/${l.id}`}>Attribution record</Link></p>
        {l.status === 'submitted' && <small>Protected for you until {day(l.protected_until)}</small>}
        {l.status === 'info_requested' && <Form to={{ path: `/partner/leads/${l.id}/info`, done: 'Sent' }} submit="Send information"><Field label="More information" wide><textarea name="requirement" rows={3} required /></Field></Form>}
        {l.status === 'rejected' && <Open label="I disagree"><Form to={{ path: '/account/tickets', next: '/partner/support/:id' }} submit="Send"><input type="hidden" name="kind" value="lead_dispute" /><input type="hidden" name="leadId" value={l.id} /><input type="hidden" name="subject" value={`Lead ${l.ref}`} /><Field label="Why should we look again?" wide><textarea name="body" rows={3} required /></Field></Form></Open>}
      </li>)}</ul>}
  </>
}
