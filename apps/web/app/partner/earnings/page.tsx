import Link from 'next/link'
import { day, Head, Money, Payouts, Status, Table, Totals } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Earnings() {
  const { totals, items, payouts } = await load('/partner/earnings')
  return <><Head title="Earnings">Money is held after each payment in case of a refund, then paid out monthly.</Head>
    <Totals rows={totals} />
    <section><h2>Every payment, explained</h2>
      <Table cols={['Customer', 'Why', 'Status', { label: 'Customer paid', num: true }, { label: 'You earn', num: true }]} empty="Your share appears here when a customer pays."
        rows={items.map((e: Row) => [<><Link href={`/partner/deals/${e.opportunity_id}`}>{e.customer_name}</Link><small>{e.product_name}, {e.invoice_ref}</small></>, e.explanation, <><Status v={e.status} />{(e.status === 'pending' || e.status === 'approved') && e.release_after && <small>Held until {day(e.release_after)}</small>}{e.hold_reason && <small>{e.hold_reason}</small>}</>, <Money key="b" v={e.base_minor} c={e.currency} />, <Money key="m" v={e.amount_minor} c={e.currency} />])} /></section>
    <section><h2>Payouts</h2><Payouts payouts={payouts} /></section></>
}
