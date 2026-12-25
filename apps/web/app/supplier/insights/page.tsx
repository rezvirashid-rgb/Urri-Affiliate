import Link from 'next/link'
import { Funnel, Lengths, Months, Tiles } from '@/components/charts.tsx'
import { Exports } from '@/components/office.tsx'
import { amountOf, countryName, day, Head, label, Money, Stars, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const WHY: Record<string, string> = { first_sale: 'New customers', recurring: 'Repeat payments', renewal: 'Renewals', upsell: 'More of the same product', cross_sell: 'Other products' }
export default async function Results() {
  const r = await load('/insights')
  return <><Head title="Results" />
    <Tiles items={[['Demos held', `${r.demos.attended} of ${r.demos.requested}`], ['Demo rating', r.demos.rating ?? 'None yet'], ['Days from lead to sale', r.cycleDays ?? 'None yet'], ['Paying customers', r.retention.active], ['Stopped', r.retention.cancelled]]} />
    <div className="charts"><Months title="Your income" rows={r.revenue} empty="Income appears here after the first payment." /><section><h2>From lead to customer</h2><Funnel f={r.funnel} /></section></div>
    <div className="charts"><section><h2>Open deals by stage</h2><Lengths empty="No open deals." rows={['open', 'qualified', 'demo', 'proposal', 'negotiation'].map((s) => ({ label: label(s), value: r.stages.find((x: Row) => x.stage_type === s)?.deals ?? 0 }))} /></section>
      <section><h2>Where demand comes from</h2><Lengths empty="No deals yet." rows={r.demand.map((d: Row) => ({ label: [countryName(d.country), d.industry !== 'Not given' && d.industry].filter(Boolean).join(', '), value: d.deals, note: `${d.won} won` }))} /></section></div>
    <div className="split"><div><section><h2>Partners</h2><Table cols={['Partner', { label: 'Leads', num: true }, { label: 'Deals', num: true }, { label: 'Won', num: true }]} empty="Nobody sells for you yet." rows={r.partners.map((p: Row) => [<>{p.name}<small>{countryName(p.country)}</small></>, p.leads, p.deals, p.won])} /></section>
      <section><h2>Renewals in the next 90 days</h2><Table cols={['Customer', 'Renews on', 'Rating']} empty="None." rows={r.renewals.map((x: Row) => [<><Link href={`/supplier/deals/${x.opportunity_id}`}>{x.customer_name}</Link><small>{x.product_name}</small></>, day(x.renews_at), <Stars key="s" v={x.stars} />])} /></section></div>
      <div><section><h2>Income by product</h2><Table cols={['Product', { label: 'Orders', num: true }, { label: 'Income', num: true }]} empty="None yet." rows={r.products.map((p: Row) => [p.name, p.orders, <Money key="m" v={p.revenue} c={p.currency} />])} /></section>
        <section><h2>Where income comes from</h2><Table cols={['Reason', { label: 'Income', num: true }]} empty="None yet." rows={r.growth.map((g: Row) => [WHY[g.trigger] ?? g.trigger, amountOf(g.amount, g.currency)])} /></section></div></div>
    <Exports base="" lists={[['deals', 'Deals'], ['orders', 'Orders'], ['earnings', 'Amounts']]} /></>
}
