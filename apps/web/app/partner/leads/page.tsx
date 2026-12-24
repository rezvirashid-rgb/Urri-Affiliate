import Link from 'next/link'
import { Field, Form } from '@/components/form.tsx'
import { day, Empty, Head, Money, Status } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Leads() {
  const leads = await load<Row[]>('/partner/leads')
  return <><Head title="Leads">Register a lead from the page of a product you sell.</Head>
    {leads.length === 0 ? <Empty>No leads yet. <Link href="/partner/products">Choose a product</Link> and introduce your first customer.</Empty> :
      <ul className="review">{leads.map((l) => <li key={l.id}>
        <div className="title"><h2>{l.company_name}</h2><Status v={l.status} label={l.status === 'submitted' ? 'Under review' : undefined} /><small>{l.ref}, {l.product_name}, {day(l.submitted_at)}</small></div>
        <p>{l.requirement}</p>
        {l.expected_value_minor && <p>Expected value <Money v={l.expected_value_minor} c={l.currency} /></p>}
        {l.partner_message && <p><strong>From the platform:</strong> {l.partner_message}</p>}
        {l.deal_id && <p><Link href={`/partner/deals/${l.deal_id}`}>Open the deal</Link></p>}
        {l.status === 'submitted' && <small>Protected for you until {day(l.protected_until)}</small>}
        {l.status === 'info_requested' && <Form to={{ path: `/partner/leads/${l.id}/info`, done: 'Sent' }} submit="Send information"><Field label="More information" wide><textarea name="requirement" rows={3} required /></Field></Form>}
      </li>)}</ul>}
  </>
}
