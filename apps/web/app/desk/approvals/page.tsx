import Link from 'next/link'
import { CommissionFields, countryName, day, amountOf, billing, Empty, Head, Status } from '@/components/ui.tsx'
import { Field, Form, Open } from '@/components/form.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Approvals() {
  const [{ organizations, offers, partnerships }, { workflows }] = await Promise.all([load('/desk/approvals'), load('/desk/products')])
  const reason = <Field label="Reason" wide><input name="reason" required /></Field>
  return <><Head title="Approvals" />
    <section><h2>Offers from companies</h2>{offers.length === 0 ? <Empty>No offers yet.</Empty> : <ul className="review">{offers.map((o: Row) => <li key={o.id}>
      <div className="title"><h3>{o.title}</h3><Status v={o.status} label={o.in_use ? 'In the catalogue' : o.status === 'submitted' ? 'To review' : undefined} /><small>{o.supplier_name}, {o.category}, {o.ref}</small></div>
      <p>{o.description}</p>
      <p>{o.pricing_model === 'net' ? `Company receives ${amountOf(o.net_price_minor, o.currency)} ${billing(o.billing)}` : `Sells at ${amountOf(o.list_price_minor, o.currency)} ${billing(o.billing)} with ${o.total_commission_bps / 100}% total commission`}. {o.white_label_allowed && !o.must_disclose_supplier ? 'Can be sold under our name.' : 'Must show the company brand.'}</p>
      {o.status === 'submitted' && <div className="inline"><Form to={{ path: `/desk/offers/${o.id}/approve` }} submit="Approve offer" /><Open label="Reject offer"><Form to={{ path: `/desk/offers/${o.id}/reject` }} submit="Reject offer" danger>{reason}</Form></Open></div>}
      {o.status === 'approved' && !o.in_use && <Open label="Create a product from this offer"><Form to={{ path: '/desk/products', done: 'Product created as a draft. Publish it under Products.' }} submit="Create product">
        <input type="hidden" name="offerId" value={o.id} />
        <Field label="Product name shown to partners"><input name="name" required /></Field>
        <Field label="Sold under"><select name="brandMode">{o.white_label_allowed && !o.must_disclose_supplier && <option value="platform">Our name (company hidden)</option>}<option value="supplier">The company brand</option></select></Field>
        <Field label="Short summary" wide><input name="summary" required /></Field>
        <Field label="Full description" wide><textarea name="description" rows={4} required /></Field>
        <Field label="Sales steps"><select name="workflow">{workflows.map((w: Row) => <option key={w.key} value={w.key}>{w.name}</option>)}</select></Field>
        <Field label="Who leads the sale"><select name="salesControl"><option value="shared">Shared</option><option value="partner_led">Partner</option><option value="supplier_led">Company</option></select></Field>
        {o.pricing_model === 'net' && <Field label={`Selling price in ${o.currency}`} hint={`The company receives ${amountOf(o.net_price_minor, o.currency)}`}><input name="price" inputMode="decimal" required /></Field>}
        <CommissionFields />
        <Field label="Reason to go below the minimum margin" hint="Admins only. Leave empty normally." wide><input name="overrideReason" /></Field>
      </Form></Open>}
    </li>)}</ul>}</section>
    <section><h2>Partner applications</h2>{partnerships.length === 0 ? <Empty>No applications yet.</Empty> : <ul className="review">{partnerships.map((p: Row) => <li key={p.id}>
      <div className="title"><h3><Link href={`/desk/organizations/${p.partner_org_id}`}>{p.partner_name}</Link> for {p.product_name}</h3><Status v={p.status} label={p.status === 'applied' ? 'To review' : undefined} /><small>{countryName(p.country)}{p.industries.length ? `, knows ${p.industries.join(', ')}` : ''}, {day(p.applied_at)}</small></div>
      {p.pitch && <p>{p.pitch}</p>}{p.flags.length > 0 && <p className="notice"><strong>Check:</strong> {p.flags.join(', ')}</p>}{p.supplier_opinion && <p><strong>The company says:</strong> {p.supplier_opinion === 'yes' ? 'good fit' : 'not a good fit'}{p.supplier_note && `. ${p.supplier_note}`}</p>}
      <div className="inline">{p.status !== 'approved' && <Form to={{ path: `/desk/partnerships/${p.id}/decision` }} submit="Approve partner"><input type="hidden" name="status" value="approved" /></Form>}
        {p.status === 'applied' && <Form to={{ path: `/desk/partnerships/${p.id}/decision` }} submit="Decline" quiet><input type="hidden" name="status" value="rejected" /></Form>}
        {p.status === 'approved' && <Form to={{ path: `/desk/partnerships/${p.id}/decision` }} submit="Suspend" quiet><input type="hidden" name="status" value="suspended" /></Form>}</div></li>)}</ul>}</section>
    <section><h2>Accounts</h2><ul className="review">{organizations.map((o: Row) => <li key={o.id}>
      <div className="title"><h3><Link href={`/desk/organizations/${o.id}`}>{o.name}</Link></h3><Status v={o.status} label={o.status === 'pending' ? 'To review' : undefined} /><small>{o.kind === 'supplier' ? 'Company' : 'Sales partner'}, {countryName(o.country)}, {o.contact}, {o.email}</small></div>
      {o.about && <p>{o.about}</p>}{o.verification === 'pending' && <p><Link href={`/desk/organizations/${o.id}`}>Identity documents to check</Link></p>}
      {o.status !== 'active' ? <div className="inline"><Form to={{ path: `/desk/organizations/${o.id}/approve` }} submit="Approve account" /></div> : <Open label="Suspend account"><Form to={{ path: `/desk/organizations/${o.id}/suspend` }} submit="Suspend account" danger>{reason}</Form></Open>}
    </li>)}</ul></section></>
}
