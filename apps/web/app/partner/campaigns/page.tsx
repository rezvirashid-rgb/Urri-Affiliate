import Link from 'next/link'
import { day, Empty, Head, many, Status } from '@/components/ui.tsx'
import { Form } from '@/components/form.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Campaigns() {
  const [all, user] = await Promise.all([load<Row[]>('/partner/campaigns'), me()])
  const may = user!.can.includes('catalogue')
  const JOIN: Record<string, string> = { requested: 'You asked to join. We will answer soon.', approved: 'You have joined.', declined: 'Your request was not accepted.' }
  return <><Head title="Campaigns">Special offers on the products you can sell. Read the terms before you promote one.</Head>
    {all.length === 0 ? <Empty>No campaigns right now. <Link href="/partner/products">See the products</Link>.</Empty> : <ul className="review">{all.map((c) => <li key={c.id}>
      <div className="title"><h2>{c.title}</h2><Status v={c.state === 'open' ? 'active' : c.state === 'coming' ? 'pending' : 'expired'} label={c.state === 'open' ? (c.days_left === 0 ? 'Ends today' : `${many(c.days_left, 'day')} left`) : c.state === 'coming' ? 'Coming' : 'Ended'} />
        <small><Link href={`/partner/products/${c.product_slug}`}>{c.product_name}</Link>, {day(c.starts_on)} to {day(c.ends_on)}</small></div>
      <p className="pre">{c.terms}</p>
      {c.rate_bps && <p><strong>Campaign rate: {c.rate_bps / 100}% of money received</strong>, on referrals made inside these dates. It stays with the referral, and applies where it is higher than the usual rate.</p>}
      {c.state === 'open' && (c.applies ? <p><small>New referrals for this product count for this campaign.</small></p> : (!c.needs_approval || c.join_status === 'approved') && <p><small>Another campaign on this product gives more, so new referrals count for that one.</small></p>)}
      {c.needs_approval && (c.join_status ? <p>{JOIN[c.join_status]} {c.join_note}</p> : c.state === 'ended' ? null : c.full ? <p>No places left.</p> : !c.sells ? <p>Sell this product first, then you can ask to join.</p> : may && <Form to={{ path: `/partner/campaigns/${c.id}/join`, done: 'Request sent' }} submit="Ask to join" />)}
      {c.target ? <p><label>Target: {c.progress} of {c.target} {c.target_kind === 'wins' ? 'deals won' : 'referrals'}<br /><progress max={c.target} value={Math.min(c.progress, c.target)} /></label></p> : null}
      {c.eligibility && <p><strong>Who it is for:</strong> {c.eligibility}</p>}
      {c.special_rules && <p><strong>Commission rules:</strong> {c.special_rules}</p>}
    </li>)}</ul>}</>
}
