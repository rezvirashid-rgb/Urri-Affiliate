import Link from 'next/link'
import { Funnel, Lengths, Months, Tiles } from '@/components/charts.tsx'
import { Exports } from '@/components/office.tsx'
import { Print } from '@/components/print.tsx'
import { RangeForm, rangeQuery } from '@/components/range.tsx'
import { amountOf, countryName, day, Empty, Head, Money, Stars, Table } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

const RANKS: Record<string, (a: Row, b: Row) => number> = { referrals: (a, b) => b.referrals - a.referrals, conversion: (a, b) => b.won / b.referrals - a.won / a.referrals, commission: (a, b) => Number(b.commission ?? 0) - Number(a.commission ?? 0) }
export default async function Results({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, user = (await me())!, dates = rangeQuery(q)
  const [r, campaigns, p] = await Promise.all([load('/insights'), load<Row[]>('/partner/campaigns'), load(`/insights/performance?${new URLSearchParams([...new URLSearchParams(dates), ['by', q.by || 'month']])}`)])
  const money = user.can.includes('money'), compare = user.accountType === 'organization' && (user.can.includes('team') || user.role === 'leader'), rank = RANKS[q.sort ?? ''] ? q.sort! : 'referrals'
  const rate = (x: Row) => (x.referrals ? `${Math.round((x.won / x.referrals) * 100)}%${x.referrals < 5 ? ' (few referrals)' : ''}` : '')
  const comparison = (rows: Row[], first: string) => {
    const sorted = [...rows].sort(RANKS[rank]), head = (key: string, label: string) => (rank === key ? `${label}, sorted` : <Link href={`?${new URLSearchParams([...new URLSearchParams(dates), ['sort', key]])}`}>{label}</Link>)
    return <Table cols={[first, { label: 'Referrals', num: true }, { label: 'Won', num: true }, { label: 'Conversion', num: true }, ...(money ? [{ label: 'Commission', num: true as const }] : [])]} empty="No referrals in these dates." keys={sorted.map((x) => `${x.name}${x.user_id ?? ''}${x.currency}`)}
      rows={[...(sorted.length > 1 ? [['Sort by', head('referrals', 'Referrals'), '', head('conversion', 'Conversion'), ...(money ? [head('commission', 'Commission')] : [])]] : []), ...sorted.map((x) => [x.name, x.referrals, x.won, rate(x), ...(money ? [<Money key="m" v={x.commission ?? '0'} c={x.currency} />] : [])])]} />
  }
  const period = (at: string) => new Date(at).toLocaleDateString('en-GB', p.by === 'year' ? { year: 'numeric', timeZone: 'UTC' } : p.by === 'month' ? { month: 'short', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const targets = campaigns.filter((c) => c.target && c.state === 'open')
  return <><Head title="Results" />
    <section><h2>For the dates you choose</h2>
      <RangeForm from={p.from} to={p.to}><label>Trend by<select name="by" defaultValue={p.by}><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option><option value="year">Year</option></select></label></RangeForm>
      <p className="moves">{['csv', 'xlsx'].map((f) => <a key={f} href={`/download/insights/export/referrals?${dates}&format=${f}`}>Download referrals as {f === 'csv' ? 'CSV' : 'Excel'}</a>)}<Print />{money && <Link href={`/partner/insights/reconciliation${dates && `?${dates}`}`}>Money reconciliation</Link>}</p></section>
    <div className="charts"><section><h2>Referrals over time</h2><Lengths empty="No referrals in these dates." rows={p.trend.map((t: Row) => ({ label: period(t.period), value: t.referrals, note: `${t.accepted} accepted, ${t.won} won` }))} /></section>
      <section><h2>From click to customer</h2><p><small>Conversion rate is won divided by referrals.{p.funnel.referrals > 0 && ` Here: ${p.funnel.won} of ${p.funnel.referrals}, ${Math.round((p.funnel.won / p.funnel.referrals) * 100)}%.`}</small></p><Lengths empty="No visits or referrals in these dates." rows={([['Clicks on your links', 'clicks'], ['Referrals', 'referrals'], ['Accepted', 'accepted'], ['Won', 'won']] as const).map(([label, k]) => ({ label, value: p.funnel[k] }))} /><p><small>Referrals you registered yourself have no clicks, so referrals can be more than clicks.</small></p></section></div>
    <section><h2>Channels</h2><Table cols={['Channel', { label: 'Clicks', num: true }, { label: 'Referrals', num: true }, { label: 'Accepted', num: true }, { label: 'Won', num: true }]} empty="Nothing in these dates." keys={p.channels.map((c: Row) => c.channel)} rows={p.channels.map((c: Row) => [c.channel, c.clicks, c.referrals, c.accepted, c.won])} /></section>
    <section><h2>Best links and campaigns</h2><Table cols={['Name', 'Kind', { label: 'Referrals', num: true }, { label: 'Won', num: true }]} empty="Referrals that came through a link or a campaign appear here." keys={p.links.map((l: Row, i: number) => i)} rows={p.links.map((l: Row) => [l.name, l.kind, l.referrals, l.won])} /></section>
    {compare && <><p><small>Conversion is the share of referrals registered in these dates that have been won: won divided by referrals. With fewer than 5 referrals the figure says little.</small></p><section><h2>Members</h2>{comparison(p.members, 'Member')}</section><section><h2>Departments, branches and teams</h2>{comparison(p.teams, 'Unit')}</section></>}
    <section><h2>Where things stand today</h2><p>The figures below are not limited by the dates above.</p></section>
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
