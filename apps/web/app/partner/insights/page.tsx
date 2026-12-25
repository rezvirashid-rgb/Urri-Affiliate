import Link from 'next/link'
import { Funnel, Lengths, Months, Tiles } from '@/components/charts.tsx'
import { Exports } from '@/components/office.tsx'
import { amountOf, countryName, day, Empty, Head, Money, Stars, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Results() {
  const [r, campaigns] = await Promise.all([load('/insights'), load<Row[]>('/partner/campaigns')])
  const targets = campaigns.filter((c) => c.target && c.state === 'open')
  return <><Head title="Results" />
    <Tiles items={[...r.lifetime.map((l: Row) => [`Earned so far, ${amountOf(l.recurring, l.currency)} of it from repeat payments`, amountOf(l.earned, l.currency)] as [string, string]), ['Paying customers', r.retention.active], ['Stopped', r.retention.cancelled], ['Courses passed', `${r.training.passed} of ${r.training.courses}`]]} />
    <div className="charts"><Months title="Your commission" rows={r.commission} empty="Your commission appears here after the first payment." /><Months title="Sales you brought" rows={r.revenue} empty="Sales appear here after the first payment." /></div>
    <div className="charts"><section><h2>From lead to customer</h2><Funnel f={r.funnel} /></section>
      <section><h2>Deals by product</h2><Lengths empty="No deals yet." rows={r.products.map((p: Row) => ({ label: p.name, value: p.deals, note: `${p.won} won, ${amountOf(p.revenue, p.currency)} in sales` }))} /></section></div>
    {targets.length > 0 && <section><h2>Campaign targets</h2><Table cols={['Campaign', 'Counts', { label: 'Done', num: true }, { label: 'Target', num: true }]} empty="" keys={targets.map((c) => c.id)} rows={targets.map((c) => [c.title, c.target_kind === 'wins' ? 'Deals won' : 'Referrals', c.progress, c.target])} /></section>}
    <section><h2>What to expect</h2><p>An estimate from your open deals and their stage. It is not a promise.</p><Table cols={['Month', { label: 'Deals', num: true }, { label: 'Likely sales', num: true }, { label: 'Likely commission', num: true }]} empty="Open deals appear here." rows={r.forecast.map((f: Row) => [new Date(`${f.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }), f.deals, <Money key="v" v={f.value} c={f.currency} />, <Money key="c" v={f.commission} c={f.currency} />])} /></section>
    <div className="split"><div><section><h2>Needs your attention</h2>{r.next.length === 0 ? <Empty>Every open deal had contact in the last week.</Empty> : <ul className="todo">{r.next.map((n: Row) => <li key={n.id}><Link href={`/partner/deals/${n.id}`}>{n.customer_name}</Link><small>No activity for {n.idle} days</small></li>)}</ul>}</section>
      <section><h2>Renewals in the next 90 days</h2><Table cols={['Customer', 'Renews on', 'Rating']} empty="None." rows={r.renewals.map((x: Row) => [<><Link href={`/partner/deals/${x.opportunity_id}`}>{x.customer_name}</Link><small>{x.product_name}</small></>, day(x.renews_at), <Stars key="s" v={x.stars} />])} /></section></div>
      <div><section><h2>Leading partners</h2><Table cols={['Place', 'Partner', { label: 'Won', num: true }]} empty="The list starts with the first sale." rows={r.ranking.map((x: Row) => [x.place, <>{x.mine ? <strong>{x.name} (you)</strong> : x.name}<small>{countryName(x.country)}</small></>, x.won])} /></section></div></div>
    <Exports base="/partner" lists={[['leads', 'Leads'], ['deals', 'Deals'], ['customers', 'Customers'], ['earnings', 'Earnings']]} /></>
}
