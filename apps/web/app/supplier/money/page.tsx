import { day, Head, Money, Payouts, Status, Table, Totals } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Payments() {
  const { totals, items, payouts } = await load('/supplier/money')
  return <><Head title="Payments">You are paid after the customer pays, delivery is confirmed and the refund period ends.</Head>
    <Totals rows={totals} />
    <section><h2>What we owe you</h2><Table cols={['Customer', 'Invoice', 'Status', { label: 'Amount', num: true }]} empty="Amounts appear here when a customer pays."
      rows={items.map((e: Row) => [<><strong>{e.customer_name}</strong><small>{e.product_name}, {e.order_ref}</small></>, e.invoice_ref, <><Status v={e.status} />{(e.status === 'pending' || e.status === 'approved') && <small>{e.release_after ? `Held until ${day(e.release_after)}` : 'Waiting for delivery'}</small>}{e.hold_reason && <small>{e.hold_reason}</small>}</>, <Money key="m" v={e.amount_minor} c={e.currency} />])} /></section>
    <section><h2>Payouts</h2><Payouts payouts={payouts} /></section></>
}
