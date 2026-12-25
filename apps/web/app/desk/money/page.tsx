import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { Exports } from '@/components/office.tsx'
import { day, Head, Money, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const COLS: Array<[string, string]> = [['cash', 'Cash'], ['owed_suppliers', 'Owed to suppliers'], ['owed_partners', 'Owed to partners'], ['tax', 'Tax to pay'], ['customer_credit', 'Customer credit'], ['gateway_fees', 'Payment fees'], ['margin', 'Our margin']]
export default async function MoneyPage() {
  const { balances, ready, payouts, invoices } = await load('/desk/money')
  return <><Head title="Money">Each legal entity keeps its own books, one per currency.</Head>
    <section><h2>Books</h2><Table cols={['Entity', ...COLS.map(([, label]) => ({ label, num: true as const })), 'Check']} empty="No payments received yet." rows={balances.map((b: Row) => [`${b.entity_name}, ${b.currency}`, ...COLS.map(([k]) => <Money key={k} v={b[k]} c={b.currency} />), b.difference === '0' ? <Status key="c" v="approved" label="Balanced" /> : <Status key="c" v="failed" label="Does not balance" />])} /></section>
    <section><h2>Ready to pay out</h2><Table cols={['Receiver', 'Entity', 'Items', { label: 'Amount', num: true }]} empty="Nothing is ready. Money is released after payment, delivery and the refund period." rows={ready.map((r: Row) => [<><Link href={`/desk/${r.kind === 'supplier' ? 'suppliers' : 'organizations'}/${r.org_id}`}>{r.name}</Link>{r.waits && <small>{r.waits}</small>}</>, r.entity, r.items, <Money key="m" v={r.amount} c={r.currency} />])} />
      {ready.length > 0 && <Form to={{ path: '/desk/payouts', done: 'Payouts created. Send the transfers, then confirm each one below.' }} submit="Create payouts" />}</section>
    <section><h2>Payouts</h2><Table cols={['Payout', 'Receiver', 'Status', { label: 'Amount', num: true }, 'Bank']} empty="No payouts yet." keys={payouts.map((x: Row) => x.id)} rows={payouts.map((p: Row) => [<>{p.ref}<small>{day(p.created_at)}, {p.entity}</small></>, p.org_name, <Status key="s" v={p.status} />, <><Money v={(BigInt(p.amount_minor) - BigInt(p.tax_minor)).toString()} c={p.currency} />{p.tax_minor !== '0' && <small>Tax kept back <Money v={p.tax_minor} c={p.currency} /></small>}</>,
      p.status !== 'processing' ? p.bank_reference ?? p.note ?? '' : <><Open label="Confirm it was paid"><Form to={{ path: `/desk/payouts/${p.id}/settle` }} submit="Confirm paid"><input type="hidden" name="status" value="paid" /><Field label="Bank reference" wide><input name="bankReference" required /></Field></Form></Open><Open label="It failed"><Form to={{ path: `/desk/payouts/${p.id}/settle` }} submit="Mark as failed" danger><input type="hidden" name="status" value="failed" /><Field label="What went wrong" wide><input name="note" required /></Field></Form></Open></>])} /></section>
    <section><h2>Customer invoices</h2><Table cols={['Invoice', 'Customer', 'Product', 'Due', 'Status', { label: 'Total', num: true }]} empty="No invoices yet." rows={invoices.map((i: Row) => [<Link key="l" href={`/desk/deals/${i.opportunity_id}`}>{i.ref}</Link>, i.customer_name, i.product_name, day(i.due_at), <Status key="s" v={i.status} />, <Money key="m" v={i.total_minor} c={i.currency} />])} /></section>
    <Exports base="" lists={[['invoices', 'Invoices'], ['payables', 'Amounts owed'], ['payouts', 'Payouts'], ['ledger', 'Accounting entries']]} /></>
}
