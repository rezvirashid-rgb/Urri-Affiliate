import { Field, Form, Open } from '@/components/form.tsx'
import { amountOf, billing, CommissionFields, CountrySelect, countryName, Empty, Head, Status, Table, Terms } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const CHECKS = { filesRebranded: 'Files and screenshots carry our brand', metadataRemoved: 'Author details are removed from files', neutralDemoAddress: 'The demo runs on a neutral address', noCompanyLinks: 'No links lead to the company' }
export default async function Products() {
  const [{ products, categories }, { offers }] = await Promise.all([load('/desk/products'), load('/desk/approvals')])
  const override = <Field label="Reason to go below the minimum margin" wide><input name="overrideReason" /></Field>
  return <><Head title="Products">Create products from approved offers under Approvals.</Head>
    {products.length === 0 ? <Empty>No products yet.</Empty> : <ul className="review">{products.map((p: Row) => {
      const others = offers.filter((o: Row) => o.status === 'approved' && o.id !== p.offer_id && o.currency === p.currency && o.billing === p.billing)
      return <li key={p.id}>
        <div className="title"><h2>{p.name}</h2><Status v={p.status} /><small>{p.brand_mode === 'platform' ? 'Our name' : 'Company brand'}, supplied by {p.supplier_name} ({p.offer_ref})</small></div>
        <p><span className="price">{amountOf(p.price_minor, p.currency)}</span> {billing(p.billing)}. {p.pricing_model === 'net' ? `Company receives ${amountOf(p.net_price_minor, p.currency)}.` : `Company gives ${p.total_commission_bps / 100}% in total.`}</p>
        <Terms components={p.components} currency={p.currency} />
        <div className="moves">
          {p.status !== 'published' ? <Open label="Publish"><Form to={{ path: `/desk/products/${p.id}/publish` }} submit="Publish product">{p.brand_mode === 'platform' && Object.entries(CHECKS).map(([k, l]) => <label className="check wide" key={k}><input type="checkbox" name={`${k}:bool`} required />{l}</label>)}</Form></Open>
            : <Open label="Take off sale"><Form to={{ path: `/desk/products/${p.id}/pause` }} submit="Take off sale" danger /></Open>}
          {p.pricing_model === 'net' && <Open label="Change price"><Form to={{ method: 'PUT', path: `/desk/products/${p.id}/price`, done: 'New price saved for new orders' }} submit="Save price"><Field label={`New price in ${p.currency}`}><input name="price" required /></Field>{override}</Form></Open>}
          <Open label="Change commission"><Form to={{ method: 'PUT', path: `/desk/products/${p.id}/commission`, done: 'New terms saved for new leads' }} submit="Save commission"><p className="wide">Leads that are already registered keep their terms.</p><CommissionFields />{override}</Form></Open>
          {others.length > 0 && <Open label="Replace the supplier"><Form to={{ method: 'PUT', path: `/desk/products/${p.id}/supplier`, done: 'Supplier replaced' }} submit="Replace supplier">
            <Field label="New offer"><select name="offerId">{others.map((o: Row) => <option key={o.id} value={o.id}>{o.supplier_name}, {o.title}</option>)}</select></Field>
            <Field label="Current customers"><select name="moveExisting:bool"><option value="false">Stay with the old supplier</option><option value="true">Move to the new supplier</option></select></Field>
            <Field label="Reason" wide><input name="reason" required /></Field>{override}</Form></Open>}
        </div></li>
    })}</ul>}
    <section><h2>Category rules</h2><Table cols={['Category', 'Company name', 'Countries']} empty="No categories." keys={categories.map((x: Row) => x.id)} rows={categories.map((c: Row) => [c.name, c.must_disclose_supplier ? 'Must be shown' : 'Can be hidden', !c.regulated ? 'All' : <>{c.countries.length ? c.countries.map(countryName).join(', ') : 'Off until approved'}<Open label="Allow a country"><Form to={{ path: `/desk/categories/${c.id}/countries` }} submit="Allow country"><Field label="Country"><CountrySelect /></Field><Field label="Legal review reference"><input name="legalNote" required /></Field></Form></Open></>])} /></section></>
}
