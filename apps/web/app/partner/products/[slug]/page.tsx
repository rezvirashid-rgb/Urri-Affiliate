import { Field, Form } from '@/components/form.tsx'
import { amountOf, billing, CountrySelect, DealFacts, Head, Status, Terms } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const LEAD: Record<string, string> = { shared: 'You and the product team share the work', partner_led: 'You lead the sale', supplier_led: 'The product team leads the sale after your introduction' }
export default async function Product({ params }: { params: Promise<{ slug: string }> }) {
  const { product: p, agreement } = await load<{ product: Row; agreement: Row }>(`/partner/products/${encodeURIComponent((await params).slug)}`)
  return <>
    <Head title={p.name}>{p.summary}</Head>
    <div className="split">
      <div>
        <p>{p.description}</p>
        {p.partnership_status === 'approved' ? (
          <section><h2>Register a lead</h2>
            <Form to={{ path: '/partner/leads', done: 'Lead registered. You will see the decision under Leads.' }} submit="Register lead">
              <input type="hidden" name="productId" value={p.id} />
              <Field label="Customer company"><input name="companyName" required /></Field>
              <Field label="Country"><CountrySelect /></Field>
              <Field label="Company website" hint="Helps us protect the lead for you"><input name="website" /></Field>
              <Field label="Registration number"><input name="regNo" /></Field>
              <Field label="Contact person"><input name="contactName" required /></Field>
              <Field label="Contact email"><input name="contactEmail" type="email" required /></Field>
              <Field label="Contact phone"><input name="contactPhone" type="tel" /></Field>
              <Field label={`Expected value in ${p.currency}`}><input name="expectedValue" inputMode="decimal" /></Field>
              <Field label="What they need" wide><textarea name="requirement" rows={4} required /></Field>
              <label className="check wide"><input type="checkbox" name="consent:bool" required /><span>The customer agreed that I share these details to discuss this product.</span></label>
            </Form></section>
        ) : p.partnership_status ? <p><Status v={p.partnership_status} label={p.partnership_status === 'applied' ? 'Application sent. We will review it soon.' : undefined} /></p> : (
          <section><h2>Apply to sell this</h2>
            <Form to={{ path: `/partner/products/${p.id}/apply`, done: 'Application sent' }} submit="Send application">
              <input type="hidden" name="agreementVersion:int" value={agreement.version} />
              <Field label="Who would you sell it to?" wide><textarea name="pitch" rows={3} /></Field>
              <details className="open wide"><summary>Read the partner agreement</summary><div><p>{agreement.body}</p></div></details>
              <label className="check wide"><input type="checkbox" name="$agree" required /><span>I accept the partner agreement, version {agreement.version}.</span></label>
            </Form></section>)}
      </div>
      <div>
        <section><h2>What you earn</h2><Terms components={p.components} currency={p.currency} /><p><small>Based on money received, before tax. These terms are fixed for each customer on the day you register the lead.</small></p></section>
        <DealFacts rows={[['Price', `${amountOf(p.price_minor, p.currency)} ${billing(p.billing)}`], ['Category', p.category], ['Made by', p.brand_name], ['Who sells', LEAD[p.sales_control]]]} />
      </div>
    </div>
  </>
}
