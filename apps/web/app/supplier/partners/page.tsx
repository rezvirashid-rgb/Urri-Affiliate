import { Field, Form, Open } from '@/components/form.tsx'
import { amountOf, Choices, countryName, day, Empty, Head, label, Stars, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const sums = (r: Record<string, string>) => Object.entries(r ?? {}).map(([c, v]) => amountOf(v, c)).join(', ')
export default async function Partners() {
  const { results, applications, matches } = await load('/supplier/partners')
  return <><Head title="Partners">The people and firms who sell for you. The platform invites and approves them.</Head>
    <section><h2>Results</h2><Table cols={['Partner', { label: 'Leads', num: true }, { label: 'Deals', num: true }, { label: 'Demos', num: true }, { label: 'Won', num: true }, 'Your income', 'Last activity']} empty="Nobody sells for you yet." rows={results.map((p: Row) => [<><strong>{p.name}</strong><small>{[countryName(p.country), p.partner_type && label(p.partner_type)].filter(Boolean).join(', ')}</small></>, p.leads, p.deals, p.demos, p.won, sums(p.revenue), day(p.last_activity_at)])} /></section>
    <section><h2>Applications</h2>{applications.length === 0 ? <Empty>No applications yet.</Empty> : <ul className="review">{applications.map((a: Row) => <li key={a.id}><div className="title"><h3>{a.partner_name}</h3><Status v={a.status} />{a.verified && <Status v="verified" />}<small>For {a.product_name}, {countryName(a.country)}{a.industries.length ? `, knows ${a.industries.join(', ')}` : ''}, {a.won} won <Stars v={a.stars} /></small></div>
      {a.pitch && <p>{a.pitch}</p>}{a.supplier_opinion && <p><strong>You said:</strong> {a.supplier_opinion === 'yes' ? 'good fit' : 'not a good fit'}{a.supplier_note && `. ${a.supplier_note}`}</p>}
      {a.status === 'applied' && <Open label={a.supplier_opinion ? 'Change your opinion' : 'Tell us what you think'}><Form to={{ path: `/supplier/partnerships/${a.id}/opinion`, done: 'Saved. The platform decides.' }} submit="Save opinion"><Field label="Your opinion"><select name="opinion"><Choices from={[['yes', 'Good fit'], ['no', 'Not a good fit']]} /></select></Field><Field label="Note"><input name="note" /></Field></Form></Open>}</li>)}</ul>}</section>
    <section><h2>Partners who may fit</h2>{matches.length === 0 ? <Empty>No suggestions right now.</Empty> : <ul className="review">{matches.map((m: Row) => <li key={`${m.product_id}${m.partner_org_id}`}><div className="title"><h3>{m.partner_name}</h3><small>For {m.product_name}, match {m.score} of 100, {countryName(m.country)}, {m.won} won <Stars v={m.stars} /></small></div><p>{m.reasons?.join(', ')}</p>
      <Form to={{ path: `/supplier/products/${m.product_id}/suggestions`, done: 'Sent. The platform will invite them.' }} submit="Ask us to invite them" quiet><input type="hidden" name="partnerOrgId" value={m.partner_org_id} /></Form></li>)}</ul>}</section></>
}
