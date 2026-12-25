import Link from 'next/link'
import { Fragment } from 'react'
import { Field, Form, Open } from '@/components/form.tsx'
import { Exports } from '@/components/office.tsx'
import { day, DealFacts, Head, Money, Payouts, Status, Table, Totals } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const WHY: Record<string, string> = { first_sale: 'First payment', recurring: 'Later payment', renewal: 'Yearly renewal', upsell: 'More of the same product', cross_sell: 'Another product' }
/** The steps from the customer's payment to the partner's bank account, in order. */
function How({ e }: { e: Row }) {
  const back = BigInt(e.amount_minor) < 0n
  return <DealFacts rows={[
    ['Customer paid', e.invoice_ref && <><Money v={e.base_minor} c={e.currency} /> without tax, on invoice {e.invoice_ref}</>],
    ['Kind of payment', e.trigger && `${WHY[e.trigger]}, number ${e.period_no} for this order`],
    ['Your terms', back && e.kind !== 'fee' ? 'The customer got money back, so the same part of your share goes back.' : e.explanation],
    [back ? 'Taken off' : 'You earn', <Money key="m" v={e.amount_minor} c={e.currency} />],
    ['Recorded', day(e.created_at)], ['Held until', e.kind !== 'fee' && e.release_after && `${day(e.release_after)}, and until the product is delivered`],
    ['Payout', e.payout_ref ? e.payout_ref : e.status === 'reversed' ? 'None, the refund cancelled it' : back ? 'Comes off your next one' : 'The next one after that']]} />
}

export default async function Earnings() {
  const { totals, items, payouts } = await load('/partner/earnings')
  return <><Head title="Earnings">Money is held after each payment in case of a refund, then paid out monthly.</Head>
    <Totals rows={totals} />
    <section><h2>Every payment, explained</h2>
      <Table cols={['Customer', 'Why', 'Status', { label: 'Customer paid', num: true }, { label: 'You earn', num: true }, 'More']} keys={items.map((e: Row) => e.id)} empty="Your share appears here when a customer pays."
        rows={items.map((e: Row) => [<>{e.opportunity_id ? <Link href={`/partner/deals/${e.opportunity_id}`}>{e.customer_name}</Link> : <strong>{e.kind === 'fee' ? 'Your plan' : 'Adjustment'}</strong>}<small>{[e.product_name, e.invoice_ref].filter(Boolean).join(', ')}</small></>, e.explanation, <><Status v={e.status} />{(e.status === 'pending' || e.status === 'approved') && e.release_after && <small>Held until {day(e.release_after)}</small>}{e.hold_reason && <small>{e.hold_reason}</small>}</>, e.opportunity_id ? <Money key="b" v={e.base_minor} c={e.currency} /> : '', <Money key="m" v={e.amount_minor} c={e.currency} />,
          <Fragment key="d"><Open label="How this was calculated"><How e={e} /></Open><Open label="I disagree"><Form to={{ path: '/account/tickets', next: '/partner/support/:id' }} submit="Send"><input type="hidden" name="kind" value="commission_dispute" /><input type="hidden" name="payableId" value={e.id} /><input type="hidden" name="subject" value={`Amount for ${e.invoice_ref ?? 'my plan'}`} /><Field label="What is wrong?" wide><textarea name="body" rows={3} required /></Field></Form></Open></Fragment>])} /></section>
    <section><h2>Payouts</h2><Payouts payouts={payouts} /></section>
    <Exports base="/partner" lists={[['earnings', 'Earnings'], ['payouts', 'Payouts']]} /></>
}
