import Link from 'next/link'
import { Fragment } from 'react'
import { Field, Form, Open } from '@/components/form.tsx'
import { Exports } from '@/components/office.tsx'
import { day, DealFacts, Empty, Head, moment, Money, Payouts, Status, Table, Totals } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

const WHY: Record<string, string> = { first_sale: 'First payment', recurring: 'Later payment', renewal: 'Yearly renewal', upsell: 'More of the same product', cross_sell: 'Another product' }
const STAGE: Record<string, string> = { requested: 'Requested', processing: 'Processing', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled' }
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
  const [{ totals, items, payouts, withdrawals, ready, accounts, minimums }, user] = await Promise.all([load('/partner/earnings'), me()])
  const may = user!.can.includes('pay')
  return <><Head title="Earnings">Money is held after each payment in case of a refund. After that it is ready, and you can withdraw it.</Head>
    <Totals rows={totals} />
    {totals.some((t: Row) => Number(t.payable) < 0) && <section className="notice"><h2>Why your balance is below zero</h2><ul className="bullets">{items.filter((e: Row) => Number(e.amount_minor) < 0 && !['paid', 'reversed'].includes(e.status) && totals.some((t: Row) => t.currency === e.currency && Number(t.payable) < 0)).map((e: Row) => <li key={e.id}><Money v={e.amount_minor} c={e.currency} />: {e.explanation}, {day(e.created_at)}{e.invoice_ref && `, invoice ${e.invoice_ref}`}. {e.opportunity_id && <Link href={`/partner/deals/${e.opportunity_id}`}>{e.customer_name}</Link>}</li>)}</ul><p>It comes off your next payments.</p></section>}
    <section><h2>Withdraw</h2>
      {minimums.length > 0 && <p><small>Smallest withdrawal: {minimums.map((m: Row, i: number) => <Fragment key={m.currency}>{i > 0 && ', '}<Money v={m.min_payout_minor} c={m.currency} /></Fragment>)}.</small></p>}
      {ready.length === 0 ? <p>Nothing is ready to withdraw yet. Money becomes ready when the refund period has passed and the product is delivered.</p> : ready.map((x: Row) => <div key={x.currency}>
        <p><strong><Money v={x.amount_minor} c={x.currency} /></strong> is ready, before any tax that must be kept back. A withdrawal takes all of it. There is no fee.</p>
        {x.minimum_minor && BigInt(x.amount_minor) < BigInt(x.minimum_minor) ? <p><small>The smallest withdrawal is <Money v={x.minimum_minor} c={x.currency} />. You need <Money v={String(BigInt(x.minimum_minor) - BigInt(x.amount_minor))} c={x.currency} /> more.</small></p>
          : withdrawals.some((w: Row) => w.currency === x.currency && w.state === 'requested') ? <p><small>You have already asked for it.</small></p>
          : accounts.length === 0 ? <p>{user!.can.includes('account') ? <><Link href="/partner/account">Add a payout account</Link>. We check it before we pay to it.</> : 'Ask an owner or admin to add a payout account.'}</p>
          : may && <Form to={{ path: '/account/payout-requests', done: 'Requested' }} submit={`Withdraw ${x.currency}`}><input type="hidden" name="currency" value={x.currency} />
            <Field label="Pay to"><select name="accountId">{accounts.map((a: Row) => <option key={a.id} value={a.id}>{a.institution} {a.hint}{a.is_default ? ' (default)' : ''}</option>)}</select></Field></Form>}</div>)}</section>
    <section><h2>Withdrawals</h2>
      {withdrawals.length === 0 ? <Empty>No withdrawals yet.</Empty> : <ul className="review">{withdrawals.map((w: Row) => <li key={w.id}>
        <div className="title"><h3><Money v={w.amount_minor} c={w.currency} /></h3><Status v={w.state === 'completed' ? 'paid' : w.state === 'requested' ? 'pending' : w.state} label={STAGE[w.state]} /><small>{day(w.created_at)}{w.institution && `, to ${w.institution} ${w.hint}`}</small></div>
        <ol className="notes"><li>Requested {moment(w.created_at)}</li>{w.payout_ref && <li>Processing as {w.payout_ref}</li>}{w.state === 'completed' && <li>Paid {day(w.paid_at)}</li>}{w.state === 'cancelled' && <li>Cancelled {moment(w.cancelled_at)}. The money is still in your balance.</li>}
          {w.state === 'failed' && <li>Did not go through: {w.failure_reason}. The money is back in your balance. <Link href="/partner/account">Check your payout account</Link></li>}</ol>
        <div className="moves">{may && w.state === 'requested' && <Open label="Cancel this withdrawal"><p>The money stays in your balance and you can ask again.</p><Form to={{ method: 'DELETE', path: `/account/payout-requests/${w.id}`, done: 'Cancelled' }} submit="Yes, cancel it" quiet /></Open>}
          {w.state === 'completed' && <Link href={`/partner/earnings/receipt/${w.id}`}>Receipt</Link>}</div></li>)}</ul>}</section>
    <section><h2>Every payment, explained</h2>
      <Table cols={['Customer', 'Why', 'Status', { label: 'Customer paid', num: true }, { label: 'You earn', num: true }, 'More']} keys={items.map((e: Row) => e.id)} empty="Your share appears here when a customer pays."
        rows={items.map((e: Row) => [<>{e.opportunity_id ? <Link href={`/partner/deals/${e.opportunity_id}`}>{e.customer_name}</Link> : <strong>{e.kind === 'fee' ? 'Your plan' : 'Adjustment'}</strong>}<small>{[e.product_name, e.invoice_ref].filter(Boolean).join(', ')}</small></>, e.explanation, <><Status v={e.status} />{(e.status === 'pending' || e.status === 'approved') && e.release_after && <small>Held until {day(e.release_after)}</small>}{e.hold_reason && <small>{e.hold_reason}</small>}</>, e.opportunity_id ? <Money key="b" v={e.base_minor} c={e.currency} /> : '', <Money key="m" v={e.amount_minor} c={e.currency} />,
          <Fragment key="d"><Open label="How this was calculated"><How e={e} /></Open><Open label="I disagree"><Form to={{ path: '/account/tickets', next: '/partner/support/:id' }} submit="Send"><input type="hidden" name="kind" value="commission_dispute" /><input type="hidden" name="payableId" value={e.id} /><input type="hidden" name="subject" value={`Amount for ${e.invoice_ref ?? 'my plan'}`} /><Field label="What is wrong?" wide><textarea name="body" rows={3} required /></Field></Form></Open></Fragment>])} /></section>
    <section><h2>Payouts</h2><Payouts payouts={payouts} /></section>
    <Exports base="/partner" lists={[['earnings', 'Earnings'], ['payouts', 'Payouts']]} /></>
}
