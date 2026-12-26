import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { CountrySelect, countryName, day, Empty, Head, Money, Status, Older } from '@/components/ui.tsx'
import { active, Filters, nothing } from '@/components/filters.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Leads({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const params = await searchParams, page = Math.max(1, Number(params.page) || 1)
  const choices = [{ name: 'status', label: 'Status', options: [['submitted', 'To decide'], ['info_requested', 'Information asked'], ['accepted', 'Accepted'], ['rejected', 'Rejected'], ['expired', 'Expired']] as Array<[string, string]> }], on = active(params, choices)
  const [leads, { products }] = await Promise.all([load<Row[]>(`/desk/leads?${new URLSearchParams({ ...on, page: String(page) })}`), load('/desk/products')])
  const live = products.filter((p: Row) => p.status === 'published')
  return <><Head title="Leads">Businesses your partners want to sell to. Customers you sell to yourself go straight to Deals.</Head>
    {live.length > 0 && <Open label="Add your own customer"><Form to={{ path: '/desk/leads', next: '/desk/:place' }} submit="Open a direct deal">
      <Field label="Product" wide><select name="productId">{live.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Company"><input name="companyName" required /></Field><Field label="Country"><CountrySelect /></Field><Field label="Contact person"><input name="contactName" required /></Field><Field label="Email"><input name="contactEmail" type="email" required /></Field><Field label="Phone"><input name="contactPhone" type="tel" /></Field><Field label="Website"><input name="website" /></Field><Field label="What do they need?" wide><textarea name="requirement" rows={3} required /></Field>
      <label className="check wide"><input type="checkbox" name="consent:bool" required /><span>The customer agreed to be contacted.</span></label></Form></Open>}
    {leads.filter((l: Row) => l.status === 'submitted').length > 1 && <Open label="Decide several at once"><Form to={{ path: '/desk/leads/bulk/decision', done: ':done decided, :failed could not be. :why' }} submit="Save decisions">
      <fieldset className="field wide"><legend>Leads to decide</legend>{leads.filter((l: Row) => l.status === 'submitted').map((l: Row) => <label className="check" key={l.id}><input type="checkbox" name="ids:many" value={l.id} />{l.company_name} ({l.ref}){l.conflict_level !== 'none' && ', possible duplicate'}</label>)}</fieldset>
      <Field label="Decision"><select name="decision"><option value="accepted">Accept</option><option value="info_requested">Ask for more information</option><option value="rejected">Reject</option></select></Field><Field label="Message to the partners"><input name="partnerMessage" /></Field></Form></Open>}
    <Filters path="/desk/leads" on={on} choices={choices} search="Company, contact, partner or product" />
    {leads.length === 0 ? <Empty>{nothing(on, '/desk/leads', 'No leads yet.')}</Empty> : <ul className="review">{leads.map((l) => {
    const open = l.status === 'submitted' || l.status === 'info_requested'
    return <li key={l.id}>
      <div className="title"><h2>{l.company_name}</h2><Status v={l.status} label={l.status === 'submitted' ? 'To decide' : undefined} /><small>{l.ref}, {l.product_name}, {countryName(l.country)}, {day(l.submitted_at)}</small></div>
      <p>{l.requirement}</p>
      <p>{l.partner_name === 'Direct sales' ? 'Your own customer' : `Introduced by ${l.partner_name}`}, supplied by {l.supplier_name}</p>
      <p>{[l.contact_name, l.contact_email, l.contact_phone, l.website].filter(Boolean).join(', ')}{l.expected_value_minor && <>, expected value <Money v={l.expected_value_minor} c={l.currency} /></>}</p>
      {l.score !== null && <p>Lead score {l.score} of 100{l.score_reasons.length > 0 && <small>. {l.score_reasons.join(', ')}</small>}</p>}
      {l.risks.length > 0 && <p className="notice"><strong>Check:</strong> {l.risks.join(', ')}</p>}
      {l.deal_id && <p><Link href={`/desk/deals/${l.deal_id}`}>Open the deal</Link></p>}
      {open && l.conflict_level !== 'none' && <div className="notice"><p><strong>Possible duplicate.</strong> {l.conflicts.map((c: Row) => `${c.partner} registered ${c.company} on ${day(c.submitted_at)} (${c.ref}, ${c.status})`).join('; ')}. The partner sees only "Under review".</p>
        <Form to={{ path: `/desk/leads/${l.id}/clear-conflict`, done: 'Cleared. You can decide on it now.' }} submit="Not a duplicate"><Field label="Reason" wide><input name="reason" required /></Field></Form></div>}
      {open && <Form to={{ path: `/desk/leads/${l.id}/decision`, done: 'Decision saved' }} submit="Save decision">
        <Field label="Decision"><select name="decision"><option value="accepted">Accept</option><option value="info_requested">Ask for more information</option><option value="rejected">Reject</option></select></Field>
        <Field label="Message to the partner"><input name="partnerMessage" /></Field><Field label="Internal note"><input name="internalNote" /></Field></Form>}
    </li>
  })}</ul>}<Older path="/desk/leads" page={page} count={leads.length} keep={on} /></>
}
