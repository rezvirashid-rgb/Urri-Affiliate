import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { AccountFields, BankAccounts, Sum, SupplierForm } from '@/components/supplier.tsx'
import { billing, Choices, countryName, day, DealFacts, Head, Money, Status, Table } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Supplier({ params }: { params: Promise<{ id: string }> }) {
  const [x, { categories }, user] = await Promise.all([load(`/desk/suppliers/${encodeURIComponent((await params).id)}`), load('/desk/products'), me()])
  const { supplier: s, offers, purchases, payouts, accounts, files, events } = x, base = `/desk/suppliers/${s.id}`, money = user!.role === 'admin' || user!.role === 'finance'
  return <><Head crumbs={[['Suppliers', '/desk/suppliers']]} title={s.name}>{`${countryName(s.country)}, ${s.ref}. Only your team can see this.`}</Head>
    {s.status !== 'active' && <p className="notice">Stopped. You cannot add new products from this supplier.</p>}
    <div className="totals"><dl>
      <div className="main"><dt>You owe</dt><dd><Sum money={s.money} of={['waiting', 'payable', 'held']} /></dd></div>
      <div><dt>Ready to pay now</dt><dd><Sum money={s.money} of={['payable']} /></dd></div><div><dt>Waiting for delivery or the refund period</dt><dd><Sum money={s.money} of={['waiting']} /></dd></div>
      <div><dt>On hold</dt><dd><Sum money={s.money} of={['held']} /></dd></div><div><dt>Paid so far</dt><dd><Sum money={s.money} of={['paid']} /></dd></div></dl></div>
    <div className="split"><div>
      <section><h2>What you buy</h2><Table cols={['Bought as', 'Sold as', { label: 'You pay', num: true }, { label: 'You sell at', num: true }, 'Status']} empty="Nothing yet. Add a product and choose this supplier." rows={offers.map((o: Row) => [
        <>{o.title}<small>{o.ref}, since {day(o.created_at)}</small></>, o.product_id ? <Link key="l" href={`/desk/products/${o.product_id}`}>{o.product_name}</Link> : 'Not on sale',
        o.pricing_model === 'net' ? <><Money v={o.net_price_minor} c={o.currency} /><small>{billing(o.billing)}</small></> : `${100 - o.total_commission_bps / 100}% of the price`, o.price_minor ? <Money key="p" v={o.price_minor} c={o.currency} /> : '',
        <Status key="s" v={o.product_status ?? (o.status === 'approved' ? 'waiting' : o.status)} label={o.product_status ? undefined : o.status === 'approved' ? 'Kept as a choice' : 'Old price'} />])} />
        <div className="moves"><Link href="/desk/products/new">Add a product</Link><Open label="Keep a price for later"><p className="wide">Save another price from this supplier, so you can switch a product to it quickly.</p><Form to={{ path: `${base}/offers`, done: 'Price saved' }} submit="Save price">
          <Field label="What they call it"><input name="title" required /></Field><Field label="Category"><select name="categoryId">{categories.filter((c: Row) => c.active).map((c: Row) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Customers pay"><select name="billing"><Choices from={[['monthly', 'Every month'], ['annual', 'Every year'], ['one_time', 'Once']]} /></select></Field><Field label="Currency"><input name="currency" defaultValue="USD" pattern="[A-Z]{3}" maxLength={3} required /></Field>
          <Field label="You pay"><input name="netPrice" inputMode="decimal" required /></Field><Field label="They allow our own brand"><select name="whiteLabelAllowed:bool"><option value="true">Yes</option><option value="false">No</option></select></Field></Form></Open></div></section>
      <section><h2>Purchases</h2><p>One line for each customer payment.</p><Table cols={['Customer', 'Date', 'Status', { label: 'Customer paid', num: true }, { label: 'You pay', num: true }]} empty="Lines appear here when a customer pays." rows={purchases.map((y: Row) => [
        <><Link href={`/desk/deals/${y.opportunity_id}`}>{y.customer_name}</Link><small>{y.product_name}, {y.invoice_ref}</small></>, day(y.created_at), <><Status v={y.status} />{y.payout_ref && <small>{y.payout_ref}{y.paid_at && `, ${day(y.paid_at)}`}</small>}</>, <Money key="b" v={y.base_minor} c={y.currency} />, <Money key="m" v={y.amount_minor} c={y.currency} />])} /></section>
      <section><h2>Payments to this supplier</h2><Table cols={['Payment', 'Status', 'Paid on', 'Bank reference', { label: 'Amount', num: true }]} empty="No payments yet. They are created under Money." rows={payouts.map((p: Row) => [p.ref, <Status key="s" v={p.status} />, day(p.paid_at), p.bank_reference ?? '', <Money key="m" v={(BigInt(p.amount_minor) - BigInt(p.tax_minor)).toString()} c={p.currency} />])} /></section>
    </div><div>
      <section><h2>Details</h2><DealFacts rows={[['Contact', s.contact_name], ['Email', s.contact_email && <a href={`mailto:${s.contact_email}`}>{s.contact_email}</a>], ['Phone', s.contact_phone && <a href={`tel:${s.contact_phone.replace(/[^\d+]/g, '')}`}>{s.contact_phone}</a>], ['Website', s.website && <a href={s.website} rel="noreferrer">{s.website.replace(/^https?:\/\//, '')}</a>], ['Hidden names', s.brand_words.join(', ')], ['Payment terms', s.payment_terms], ['Contract until', day(s.contract_until)], ['Notes', s.notes && <span className="pre">{s.notes}</span>]]} />
        <Open label="Change details"><SupplierForm s={s} /></Open></section>
      <section><h2>Contracts and files</h2><Table cols={['File', 'Added']} empty="No files yet." rows={files.map((f: Row) => [<a key="f" href={`/download/desk/files/${f.id}`}>{f.label}</a>, <>{day(f.created_at)}<small>{f.added_by}</small></>])} />
        <Open label="Add a file"><Form to={{ path: `${base}/files`, done: 'File added' }} submit="Add file"><Field label="File" hint="PDF, Office, text or picture, up to 10 MB" wide><input type="file" name="_:file" required /></Field></Form></Open></section>
      <BankAccounts accounts={accounts} money={money}><Form to={{ path: `${base}/accounts`, done: 'Saved. Check it before the next payment.' }} submit="Save account"><AccountFields country={s.country} /></Form></BankAccounts>
      <section><h2>History</h2><ol className="timeline">{events.map((e: Row) => <li key={e.id}><time dateTime={e.at}>{day(e.at)}</time><div>{e.summary}</div></li>)}</ol></section></div></div></>
}
