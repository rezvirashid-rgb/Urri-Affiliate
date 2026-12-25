import { Field, Form, Open } from '@/components/form.tsx'
import { amountOf, Countries, billing, Head, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Offers() {
  const { offers, categories } = await load('/supplier/offers')
  return <><Head title="Offers">Tell us what you can supply. We review it, then list it for partners.</Head>
    <Table cols={['Offer', 'Your terms', 'Name shown to buyers', 'Status']} empty="You have not submitted an offer yet."
      rows={offers.map((o: Row) => [<><strong>{o.title}</strong><small>{o.ref}, {o.category}</small></>, o.pricing_model === 'net' ? `${amountOf(o.net_price_minor, o.currency)} to you, ${billing(o.billing)}` : `${amountOf(o.list_price_minor, o.currency)} ${billing(o.billing)}, less ${o.total_commission_bps / 100}%`, o.white_label_allowed ? 'Yours or ours' : 'Yours only',
        <><Status v={o.live ? 'published' : o.status} label={o.live ? 'On sale' : o.status === 'submitted' ? 'Under review' : undefined} />{o.decision_note && <small>{o.decision_note}</small>}</>])} />
    <Open label="Submit an offer"><Form to={{ path: '/supplier/offers', done: 'Offer submitted for review' }} submit="Submit offer">
      <Field label="Product or service name" wide><input name="title" required /></Field>
      <Field label="Description" wide><textarea name="description" rows={4} required /></Field>
      <Field label="Category"><select name="categoryId">{categories.map((c: Row) => <option key={c.id} value={c.id}>{c.name}{c.regulated ? ' (needs legal approval)' : ''}</option>)}</select></Field>
      <Field label="Customers pay"><select name="billing"><option value="one_time">Once</option><option value="monthly">Every month</option><option value="annual">Every year</option></select></Field>
      <Field label="Currency"><select name="currency">{['BDT', 'USD', 'EUR', 'GBP', 'SGD', 'AED', 'INR', 'AUD', 'CAD', 'JPY'].map((c) => <option key={c}>{c}</option>)}</select></Field>
      <Field label="How you price it"><select name="pricingModel"><option value="net">I set what I receive, you set the selling price</option><option value="share">I set the selling price and give a commission</option></select></Field>
      <Field label="Amount you receive" hint="If you set what you receive"><input name="netPrice" inputMode="decimal" /></Field>
      <Field label="Selling price" hint="If you set the selling price"><input name="listPrice" inputMode="decimal" /></Field>
      <Field label="Total commission, %" hint="If you set the selling price. Covers us and the partner."><input name="totalCommissionBps:percent" inputMode="decimal" /></Field>
      <Field label="May we sell it under our name?"><select name="whiteLabelAllowed:bool"><option value="true">Yes, your name stays private</option><option value="false">No, show our brand</option></select></Field>
      <h3 className="wide">Help partners sell it</h3>
      <Field label="Problems it solves" wide><textarea name="details.problems" rows={2} /></Field>
      <Field label="Features" hint="One on each line" wide><textarea name="details.features:lines" rows={4} /></Field>
      <Field label="What the customer needs first" wide><textarea name="details.requirements" rows={2} /></Field>
      <Field label="Support" wide><textarea name="details.support" rows={2} /></Field>
      <Field label="Best customers"><input name="details.targetCustomers" /></Field>
      <Field label="Industries" hint="Separated by commas"><input name="details.industries:list" /></Field>
      <Field label="Company sizes" hint="Separated by commas"><input name="details.segments:list" /></Field>
      <Field label="Setup steps after the sale" hint="One on each line"><textarea name="details.onboarding:lines" rows={3} /></Field>
      <Field label="Countries you can serve" hint="Choose none if you serve every country" wide><Countries name="details.countries" value={[]} /></Field>
      <Field label="Delivery and support terms" wide><textarea name="deliveryTerms" rows={2} /></Field>
    </Form></Open></>
}
