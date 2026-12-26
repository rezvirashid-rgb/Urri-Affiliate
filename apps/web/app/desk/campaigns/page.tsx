import { Field, Form, Open } from '@/components/form.tsx'
import { day, Empty, Head } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Campaigns() {
  const { campaigns, products, joins, partners } = await load('/desk/campaigns')
  const fields = (c?: Row) => <>
    <Field label="Product"><select name="productId" defaultValue={c?.product_id}>{products.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
    <Field label="Campaign name"><input name="title" defaultValue={c?.title} required /></Field>
    <Field label="Starts"><input name="startsOn" type="date" defaultValue={c?.starts_on.slice(0, 10)} required /></Field>
    <Field label="Ends"><input name="endsOn" type="date" defaultValue={c?.ends_on.slice(0, 10)} required /></Field>
    <Field label="Terms" wide><textarea name="terms" rows={4} defaultValue={c?.terms} required /></Field>
    <Field label="Who it is for" wide><input name="eligibility" defaultValue={c?.eligibility ?? ''} /></Field>
    <Field label="Commission notes" hint="Shown to partners as written" wide><textarea name="specialRules" rows={2} defaultValue={c?.special_rules ?? ''} /></Field>
    <Field label="Campaign rate, %" hint="Replaces a lower percentage for referrals made inside the dates"><input name="rateBps:percent" inputMode="decimal" defaultValue={c?.rate_bps ? c.rate_bps / 100 : ''} /></Field>
    <Field label="Reason, if the margin is below the minimum"><input name="overrideReason" /></Field>
    <Field label="Joining needs our approval"><input type="checkbox" name="needsApproval:bool" defaultChecked={c?.needs_approval} /></Field>
    <Field label="Places for partners" hint="Only with approval. Empty for no limit"><input name="maxPartners" type="number" min={1} defaultValue={c?.max_partners ?? ''} /></Field>
    <Field label="Target counts"><select name="targetKind" defaultValue={c?.target_kind ?? ''}><option value="">No target</option><option value="leads">Referrals</option><option value="wins">Deals won</option></select></Field>
    <Field label="Target for each partner"><input name="targetCount" type="number" min={1} defaultValue={c?.target_count ?? ''} /></Field></>
  return <><Head title="Campaigns">Partners who sell the product are told when a campaign starts, and a week and a day before it ends.</Head>
    {products.length > 0 && <Open label="Add a campaign"><Form to={{ path: '/desk/campaigns', done: 'Campaign published' }} submit="Publish campaign">{fields()}</Form></Open>}
    {campaigns.length === 0 ? <Empty>No campaigns yet.</Empty> : <ul className="review">{campaigns.map((c: Row) => <li key={c.id}>
      <div className="title"><h2>{c.title}</h2><small>{c.product_name}, {day(c.starts_on)} to {day(c.ends_on)}</small></div>
      <p className="pre">{c.terms}</p>
      {joins.filter((j: Row) => j.campaign_id === c.id).map((j: Row) => <div key={j.org_id} className="moves"><span>{j.partner}: {j.status}</span>{j.status === 'requested' && (['yes', 'no'] as const).map((a) => <Form key={a} to={{ path: `/desk/campaigns/${c.id}/joins/${j.org_id}`, done: 'Saved' }} submit={a === 'yes' ? `Accept ${j.partner}` : 'Decline'} quiet={a === 'no'}><input type="hidden" name="approve" value={a} /></Form>)}</div>)}
      {c.target_kind && partners.some((p: Row) => p.product_id === c.product_id) && <Open label="Set one partner's own target"><Form to={{ method: 'PUT', path: `/desk/campaigns/${c.id}/target`, done: 'Target saved' }} submit="Save target"><Field label="Partner"><select name="orgId">{partners.filter((p: Row) => p.product_id === c.product_id).map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Target"><input name="count" type="number" min={1} required /></Field></Form></Open>}
      <Open label="Change"><Form to={{ method: 'PUT', path: `/desk/campaigns/${c.id}`, done: 'Saved' }} submit="Save campaign">{fields(c)}</Form></Open></li>)}</ul>}</>
}
