import { Field, Form } from '@/components/form.tsx'
import { countryName, day, Empty, Head, Status } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Leads() {
  const leads = await load<Row[]>('/supplier/leads')
  return <><Head title="Leads">Tell us whether you can serve these customers. We make the final decision.</Head>
    {leads.length === 0 ? <Empty>No leads are waiting for you.</Empty> : <ul className="review">{leads.map((l) => <li key={l.id}>
      <div className="title"><h2>{l.company_name}</h2>{l.supplier_response !== 'pending' && <Status v={l.supplier_response} />}<small>{l.ref}, {l.offer_title}, {countryName(l.country)}, introduced by {l.partner_name} on {day(l.submitted_at)}</small></div>
      <p>{l.requirement}</p>{l.score !== null && <p>Lead score {l.score} of 100{l.score_reasons.length > 0 && <small>. {l.score_reasons.join(', ')}</small>}{l.expected_close && `. Likely to close on ${day(l.expected_close)}`}</p>}{l.supplier_note && <p><strong>Your note:</strong> {l.supplier_note}</p>}
      {l.supplier_response === 'pending' && <Form to={{ path: `/supplier/leads/${l.id}/response`, done: 'Answer sent' }} submit="Send answer">
        <Field label="Can you serve this customer?"><select name="canServe:bool"><option value="true">Yes</option><option value="false">No</option></select></Field>
        <Field label="Note for the platform"><input name="note" /></Field></Form>}
    </li>)}</ul>}</>
}
