import Link from 'next/link'
import { Choices, day, Empty, Head, Money, Table } from '@/components/ui.tsx'
import { load, me, type Row, search } from '@/lib/api.ts'

const KEYS = ['from', 'to', 'partner', 'customer', 'product', 'supplier', 'by']
const BY: Array<[string, string]> = [['partner', 'Partner'], ['customer', 'Customer'], ['product', 'Product'], ['supplier', 'Supplier']]
const PLACE: Record<string, (id: string) => string> = { customer: (id) => `/desk/customers/${id}`, partner: (id) => `/desk/organizations/${id}`, product: (id) => `/desk/products/${id}`, supplier: (id) => `/desk/suppliers/${id}` }
const num = (label: string) => ({ label, num: true as const })
const share = (part: string, whole: bigint) => (whole > 0n ? `${(Number((BigInt(part) * 1000n) / whole) / 10).toFixed(1)}%` : '')
const kept = (r: Row) => BigInt(r.price) - BigInt(r.refund)

/** What we still owe for one sale. A negative amount comes off the next payout. */
function Owed({ v, c, amount }: { v: string; c: string; amount: string }) {
  if (v !== '0') return BigInt(v) > 0n ? <small>Still owed <Money v={v} c={c} /></small> : <small>To take back <Money v={v.slice(1)} c={c} /></small>
  return amount === '0' ? null : <small>Paid</small>
}

/** Months for quick choices, in UTC like the report. */
function periods(): Array<[string, string, string]> {
  const now = new Date(), y = now.getUTCFullYear(), m = now.getUTCMonth(), iso = (d: Date) => d.toISOString().slice(0, 10)
  return [['This month', iso(new Date(Date.UTC(y, m, 1))), iso(new Date(Date.UTC(y, m + 1, 0)))], ['Last month', iso(new Date(Date.UTC(y, m - 1, 1))), iso(new Date(Date.UTC(y, m, 0)))], ['This year', `${y}-01-01`, `${y}-12-31`], ['All time', '', '']]
}

export default async function Sales({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, by = BY.find(([k]) => k === q.by)?.[0] ?? 'partner'
  const [{ totals, other, groups, lines, choices }, user] = await Promise.all([load(`/desk/sales?${search(q, ...KEYS)}`), me()])
  const link = (over: Record<string, string>) => `/desk/sales?${search({ ...q, ...over }, ...KEYS)}`
  const pick = (name: string, label: string) => <label>{label}<select name={name} defaultValue={q[name] ?? ''}><option value="">All</option>{choices[name].map((o: Row) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
  return <><Head title="Sales and profit">Who sold what to whom, what each sale cost you and what you kept. Amounts come straight from the books.</Head>
    <section><p className="moves">{periods().map(([label, from, to]) => <Link key={label} href={link({ from, to })} aria-current={(q.from ?? '') === from && (q.to ?? '') === to ? 'true' : undefined}>{label}</Link>)}</p>
      <form className="filters">
        <label>From<input name="from" type="date" defaultValue={q.from} /></label><label>To<input name="to" type="date" defaultValue={q.to} /></label>
        {pick('partner', 'Sold by')}{pick('customer', 'Customer')}{pick('product', 'Product')}{pick('supplier', 'Supplier')}
        <label>Add up by<select name="by" defaultValue={by}><Choices from={BY} /></select></label><button className="button quiet">Show</button></form></section>
    {totals.length === 0 ? <Empty>No customer payments in this selection.</Empty> : <div className="totals">{totals.map((t: Row) => { const o = other.find((x: Row) => x.currency === t.currency); return <dl key={t.currency}>
      <div className="main"><dt>You kept{kept(t) > 0n && `, ${share(t.profit, kept(t))}`}</dt><dd><Money v={t.profit} c={t.currency} /></dd></div>
      <div><dt>{t.sales} {t.sales === 1 ? 'payment' : 'payments'} from {t.customers} {t.customers === 1 ? 'customer' : 'customers'}, before tax</dt><dd><Money v={t.price} c={t.currency} /></dd></div>
      {t.refund !== '0' && <div><dt>Refunded</dt><dd><Money v={`-${t.refund}`} c={t.currency} /></dd></div>}
      <div><dt>Suppliers</dt><dd><Money v={(-BigInt(t.cost)).toString()} c={t.currency} /></dd></div><div><dt>Partners</dt><dd><Money v={(-BigInt(t.commission)).toString()} c={t.currency} /></dd></div><div><dt>Payment fees</dt><dd><Money v={(-BigInt(t.fee)).toString()} c={t.currency} /></dd></div>
      <div><dt>Tax collected, not yours</dt><dd><Money v={t.tax} c={t.currency} /></dd></div>
      {o && o.steps !== '0' && <div><dt>Also paid to partners for steps before a sale</dt><dd><Money v={o.steps} c={t.currency} /></dd></div>}
      {o && o.plans !== '0' && <div><dt>Also received for partner plans</dt><dd><Money v={o.plans} c={t.currency} /></dd></div>}
      {o && o.extra_fees !== '0' && <div><dt>Fees on payments made twice</dt><dd><Money v={o.extra_fees} c={t.currency} /></dd></div>}</dl> })}</div>}
    {groups.length > 0 && <section><h2>By {by}</h2><Table cols={[BY.find(([k]) => k === by)![1], num('Payments'), num('Sold, before tax'), num('Suppliers'), num('Partners'), num('Fees'), num('You kept')]} empty="" keys={groups.map((g: Row) => g.id + g.currency)} rows={groups.map((g: Row) => [
      <>{PLACE[by] && g.name !== 'Direct sales' ? <Link href={PLACE[by]!(g.id)}>{g.name}</Link> : <strong>{g.name}</strong>}<small><Link href={link({ [by]: g.id })}>Only these sales</Link></small></>, g.sales, <Money key="p" v={kept(g).toString()} c={g.currency} />, <Money key="c" v={g.cost} c={g.currency} />, <Money key="m" v={g.commission} c={g.currency} />, <Money key="f" v={g.fee} c={g.currency} />,
      <><Money v={g.profit} c={g.currency} /><small>{share(g.profit, kept(g))}</small></>])} /></section>}
    {lines.length > 0 && <section><h2>Every payment</h2><p>A refund is taken off the sale it belongs to.{lines.length === 200 && ' This list shows the newest 200. The totals and the spreadsheet have them all.'}</p>
      <Table cols={['Customer', 'Sold by', num('Before tax'), num('Supplier'), num('Partner'), num('Fee'), num('You kept')]} empty="" keys={lines.map((s: Row) => s.id)} rows={lines.map((s: Row) => [
        <><Link href={`/desk/deals/${s.deal_id}`}>{s.customer}</Link><small>{s.product}</small><small>{s.invoice_ref}, {day(s.at)}</small></>, s.partner,
        <><Money v={s.price} c={s.currency} />{s.refund !== '0' && <small>Refunded <Money v={s.refund} c={s.currency} /></small>}</>, <><Money v={s.cost} c={s.currency} /><small>{s.supplier}</small><Owed v={s.supplier_owed} c={s.currency} amount={s.cost} /></>,
        <><Money v={s.commission} c={s.currency} /><Owed v={s.partner_owed} c={s.currency} amount={s.commission} /></>, <Money key="f" v={s.fee} c={s.currency} />, <><Money v={s.profit} c={s.currency} /><small>{share(s.profit, kept(s))}</small></>])} />
      {(user!.role === 'admin' || user!.role === 'finance') && <p><a href={`/download/desk/sales/export?${search(q, ...KEYS)}`}>Download as a spreadsheet</a></p>}</section>}</>
}
