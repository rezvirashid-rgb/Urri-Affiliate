import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { amountOf, billing, CommissionFields, Empty, Head, Status, Terms } from '@/components/ui.tsx'
import { active, Filters, matches, nothing } from '@/components/filters.tsx'
import { load, type Row } from '@/lib/api.ts'

const CHECKS = { filesRebranded: 'Files and screenshots carry our brand', metadataRemoved: 'Author details are removed from files', neutralDemoAddress: 'The demo runs on a neutral address', noCompanyLinks: 'No links lead to the supplier' }
export default async function Products({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const [params, { products, offers }] = await Promise.all([searchParams, load('/desk/products')])
  const choices = [{ name: 'status', label: 'State', options: [['published', 'On sale'], ['draft', 'Draft'], ['paused', 'Off sale']] as Array<[string, string]> }], on = active(params, choices)
  const shown = products.filter((p: Row) => matches(on.q, p.name, p.supplier_name) && (!on.status || p.status === on.status))
  const override = <Field label="Reason to go below the minimum profit" wide><input name="overrideReason" /></Field>
  return <><Head title="Products">Everything you sell, with what you pay for it. Partners and customers never see your cost. They see the supplier's brand only where you choose the original brand.</Head>
    <div className="moves"><Link className="button" href="/desk/products/new">Add a product</Link><Link className="button quiet" href="/desk/products/import">Import a spreadsheet</Link></div>
    {products.length > 0 && <Filters path="/desk/products" on={on} choices={choices} search="Product or supplier" />}
    {shown.length === 0 ? <Empty>{nothing(on, '/desk/products', 'No products yet.')}</Empty> : <ul className="review">{shown.map((p: Row) => {
      const others = offers.filter((o: Row) => o.id !== p.offer_id && o.currency === p.currency && o.billing === p.billing)
      return <li key={p.id}>
        <div className="title"><h2><Link href={`/desk/products/${p.id}`}>{p.name}</Link></h2><Status v={p.status} /><small>{p.brand_mode === 'platform' ? 'Our own brand' : 'Original brand'}, bought from <Link href={`/desk/suppliers/${p.supplier_id}`}>{p.supplier_name}</Link></small></div>
        <p><span className="price">{amountOf(p.price_minor, p.currency)}</span> {billing(p.billing)}. {p.pricing_model === 'net' ? `You pay ${amountOf(p.net_price_minor, p.currency)}.` : `The supplier gives you ${p.total_commission_bps / 100}% of the price.`}</p>
        <Terms components={p.components} currency={p.currency} />
        <div className="moves">
          {p.status !== 'published' ? <Open label="Publish"><Form to={{ path: `/desk/products/${p.id}/publish` }} submit="Publish product">{p.brand_mode === 'platform' && Object.entries(CHECKS).map(([k, l]) => <label className="check wide" key={k}><input type="checkbox" name={`${k}:bool`} required />{l}</label>)}</Form></Open>
            : <Open label="Take off sale"><Form to={{ path: `/desk/products/${p.id}/pause` }} submit="Take off sale" danger /></Open>}
          {p.pricing_model === 'net' && <Open label="Change price"><Form to={{ method: 'PUT', path: `/desk/products/${p.id}/price`, done: 'New price saved for new orders' }} submit="Save price"><Field label={`New price in ${p.currency}`}><input name="price" required /></Field><Field label="Starts on" hint="Leave empty for today"><input name="from" type="date" /></Field>{override}</Form></Open>}
          <details className="open more"><summary>More</summary><div className="moves">
          {p.pricing_model === 'net' && <Open label="Change what you pay"><Form to={{ method: 'PUT', path: `/desk/products/${p.id}/cost`, done: 'New purchase price saved' }} submit="Save purchase price"><Field label={`You now pay in ${p.currency}`} hint={`Until now ${amountOf(p.net_price_minor, p.currency)}`}><input name="cost" inputMode="decimal" required /></Field>
            <Field label="Current customers"><select name="moveExisting:bool"><option value="false">Keep the old purchase price</option><option value="true">Use the new one from the next invoice</option></select></Field><Field label="Reason" wide><input name="reason" required /></Field>{override}</Form></Open>}
          <Open label="Set availability"><Form to={{ method: 'PUT', path: `/desk/products/${p.id}/availability`, done: 'Availability saved' }} submit="Save availability"><Field label="New links and referrals"><select name="availability" defaultValue={p.availability}><option value="active">Active: taken</option><option value="unavailable">Temporarily unavailable: not taken</option><option value="paused">Paused: not taken</option><option value="discontinued">Discontinued: not taken</option></select></Field></Form></Open>
          <Open label="Change commission"><Form to={{ method: 'PUT', path: `/desk/products/${p.id}/commission`, done: 'New terms saved for new leads' }} submit="Save commission"><p className="wide">Leads that are already registered keep their terms.</p><CommissionFields /><Field label="Starts on" hint="Leave empty for today"><input name="from" type="date" /></Field>{override}</Form></Open>
          <Open label="Delivery steps"><Form to={{ method: 'PUT', path: `/desk/products/${p.id}/fulfilment`, done: 'Delivery steps saved' }} submit="Save delivery"><Field label="Usual days to deliver"><input name="days" type="number" min={1} max={730} defaultValue={p.delivery_days ?? ''} /></Field><Field label="Steps, one on each line" wide><textarea name="steps:lines" rows={4} defaultValue={(p.delivery_steps ?? []).join('\n')} /></Field></Form></Open>
          {others.length > 0 && <Open label="Replace the supplier"><Form to={{ method: 'PUT', path: `/desk/products/${p.id}/supplier`, done: 'Supplier replaced' }} submit="Replace supplier">
            <Field label="Buy it from"><select name="offerId">{others.map((o: Row) => <option key={o.id} value={o.id}>{o.supplier_name}, {o.title}{o.net_price_minor && `, ${amountOf(o.net_price_minor, o.currency)}`}</option>)}</select></Field>
            <Field label="Current customers"><select name="moveExisting:bool"><option value="false">Stay with the old supplier</option><option value="true">Move to the new supplier</option></select></Field>
            <Field label="Reason" wide><input name="reason" required /></Field>{override}</Form></Open>}
          </div></details>
        </div></li>
    })}</ul>}</>
}
