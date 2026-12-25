import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { Exports } from '@/components/office.tsx'
import { day, Head, Money, Payouts, Status, Table, Totals } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Earnings() {
  const { totals, items, payouts } = await load('/partner/earnings')
  return <><Head title="Earnings">Money is held after each payment in case of a refund, then paid out monthly.</Head>
    <Totals rows={totals} />
    <section><h2>Every payment, explained</h2>
      <Table cols={['Customer', 'Why', 'Status', { label: 'Customer paid', num: true }, { label: 'You earn', num: true }, 'Problem?']} keys={items.map((e: Row) => e.id)} empty="Your share appears here when a customer pays."
        rows={items.map((e: Row) => [<>{e.opportunity_id ? <Link href={`/partner/deals/${e.opportunity_id}`}>{e.customer_name}</Link> : <strong>{e.kind === 'fee' ? 'Your plan' : 'Adjustment'}</strong>}<small>{[e.product_name, e.invoice_ref].filter(Boolean).join(', ')}</small></>, e.explanation, <><Status v={e.status} />{(e.status === 'pending' || e.status === 'approved') && e.release_after && <small>Held until {day(e.release_after)}</small>}{e.hold_reason && <small>{e.hold_reason}</small>}</>, e.opportunity_id ? <Money key="b" v={e.base_minor} c={e.currency} /> : '', <Money key="m" v={e.amount_minor} c={e.currency} />,
          <Open key="d" label="I disagree"><Form to={{ path: '/account/tickets', next: '/partner/support/:id' }} submit="Send"><input type="hidden" name="kind" value="commission_dispute" /><input type="hidden" name="payableId" value={e.id} /><input type="hidden" name="subject" value={`Amount for ${e.invoice_ref ?? 'my plan'}`} /><Field label="What is wrong?" wide><textarea name="body" rows={3} required /></Field></Form></Open>])} /></section>
    <section><h2>Payouts</h2><Payouts payouts={payouts} /></section>
    <Exports base="/partner" lists={[['earnings', 'Earnings'], ['payouts', 'Payouts']]} /></>
}
