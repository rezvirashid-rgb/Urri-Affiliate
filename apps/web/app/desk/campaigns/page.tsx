import { Field, Form, Open } from '@/components/form.tsx'
import { day, Empty, Head } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Campaigns() {
  const { campaigns, products } = await load('/desk/campaigns')
  const fields = (c?: Row) => <>
    <Field label="Product"><select name="productId" defaultValue={c?.product_id}>{products.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
    <Field label="Campaign name"><input name="title" defaultValue={c?.title} required /></Field>
    <Field label="Starts"><input name="startsOn" type="date" defaultValue={c?.starts_on.slice(0, 10)} required /></Field>
    <Field label="Ends"><input name="endsOn" type="date" defaultValue={c?.ends_on.slice(0, 10)} required /></Field>
    <Field label="Terms" wide><textarea name="terms" rows={4} defaultValue={c?.terms} required /></Field>
    <Field label="Who it is for" wide><input name="eligibility" defaultValue={c?.eligibility ?? ''} /></Field>
    <Field label="Commission rules" hint="Shown to partners. Commission is still calculated from the product's terms." wide><textarea name="specialRules" rows={2} defaultValue={c?.special_rules ?? ''} /></Field></>
  return <><Head title="Campaigns">Partners who sell the product are told when a campaign starts, and a week and a day before it ends.</Head>
    {products.length > 0 && <Open label="Add a campaign"><Form to={{ path: '/desk/campaigns', done: 'Campaign published' }} submit="Publish campaign">{fields()}</Form></Open>}
    {campaigns.length === 0 ? <Empty>No campaigns yet.</Empty> : <ul className="review">{campaigns.map((c: Row) => <li key={c.id}>
      <div className="title"><h2>{c.title}</h2><small>{c.product_name}, {day(c.starts_on)} to {day(c.ends_on)}</small></div>
      <p className="pre">{c.terms}</p>
      <Open label="Change"><Form to={{ method: 'PUT', path: `/desk/campaigns/${c.id}`, done: 'Saved' }} submit="Save campaign">{fields(c)}</Form></Open></li>)}</ul>}</>
}
