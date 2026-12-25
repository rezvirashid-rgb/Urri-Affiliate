import { ReportEmails } from '@/components/report-emails.tsx'
import Link from 'next/link'
import { Funnel, Lengths, Months, Tiles } from '@/components/charts.tsx'
import { Exports } from '@/components/office.tsx'
import { amountOf, countryName, day, Empty, Head, label, Money, Stars, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Results() {
  const r = await load('/insights'), sums = (x: Row[]) => x.map((y) => amountOf(y.amount, y.currency)).join(', ') || 'None yet'
  return <><Head title="Results" />
    <Tiles items={[['Repeat income a month', sums(r.recurring)], ['Paid out so far', sums(r.payouts)], ['Active partners', `${r.counts.active_partners} of ${r.counts.partners}`], ['Suppliers', r.counts.suppliers], ['Products on sale', r.counts.products], ['Open requests', r.counts.tickets], ['Subscriptions kept', `${r.retention.active} of ${r.retention.total}`]]} />
    <div className="charts"><Months title="Customer payments, before tax" rows={r.sales} empty="Sales appear here after the first payment." /><Months title="Our margin" rows={r.margin} empty="Margin appears here after the first payment." /></div>
    <div className="charts"><section><h2>From lead to customer</h2><Funnel f={r.funnel} /></section><section><h2>Demand by country</h2><Lengths empty="No enquiries or leads yet." rows={r.demand.map((d: Row) => ({ label: countryName(d.country), value: d.requests, note: `${d.enquiries} of them from public pages` }))} /></section></div>
    <div className="split"><div>
      <section><h2>Fraud signs</h2>{r.risks.length === 0 ? <Empty>No lead has a warning.</Empty> : <ul className="review">{r.risks.map((x: Row) => <li key={x.id}><div className="title"><h3>{x.company_name}</h3><Status v={x.status} /><small>{x.ref}, <Link href={`/desk/organizations/${x.partner_org_id}`}>{x.partner_name}</Link></small></div><p>{x.risks.join(', ')}</p></li>)}</ul>}</section>
      <section><h2>Partners</h2><Table cols={['Partner', { label: 'Leads', num: true }, { label: 'Won', num: true }, 'Rating', 'Last active']} empty="No partners yet." rows={r.partners.map((p: Row) => [<><Link href={`/desk/organizations/${p.id}`}>{p.name}</Link><small>{countryName(p.country)}</small></>, p.leads, p.won, <Stars key="s" v={p.stars} />, day(p.last_active)])} /></section>
      <section><h2>Suppliers</h2><Table cols={['Supplier', { label: 'Leads', num: true }, { label: 'Won', num: true }, { label: 'Late deliveries', num: true }]} empty="No suppliers yet." rows={r.suppliers.map((c: Row) => [<Link key="l" href={`/desk/suppliers/${c.id}`}>{c.name}</Link>, c.leads, c.won, c.late])} /></section>
      <section><h2>Customers by total paid</h2><Table cols={['Customer', 'Since', { label: 'Products', num: true }, { label: 'Paid, before tax', num: true }]} empty="Customers appear here after their first payment." rows={r.best.map((c: Row) => [<Link key="l" href={`/desk/deals/${c.deal_id}`}>{c.name}</Link>, day(c.since), c.products, <Money key="m" v={c.paid} c={c.currency} />])} /></section>
      <section><h2>What works</h2><p>Groups of deals that were won most often.</p><Table cols={['Category', 'Kind of partner', 'Industry', 'Country', { label: 'Won', num: true }]} empty="Patterns appear after the first wins." rows={r.patterns.map((p: Row) => [p.category, p.partner_type ? label(p.partner_type) : 'Not given', p.industry ?? 'Not given', countryName(p.country), `${p.won} of ${p.deals}`])} /></section>
    </div><div>
      <section><h2>Customers who need attention</h2><Table cols={['Customer', 'Health', 'Why']} empty="Every customer is doing well." rows={r.customers.map((c: Row) => [<Link key="l" href={`/desk/customers/${c.id}`}>{c.name}</Link>, <Status key="s" v={c.health === 'at_risk' ? 'failed' : 'waiting'} label={c.health === 'at_risk' ? 'At risk' : 'Watch'} />, c.reasons.join(', ')])} /></section>
      <section><h2>We owe</h2><Table cols={['Currency', { label: 'Partners', num: true }, { label: 'Suppliers', num: true }]} empty="Nothing is owed." rows={r.liabilities.map((l: Row) => [l.currency, <Money key="p" v={l.partners} c={l.currency} />, <Money key="s" v={l.suppliers} c={l.currency} />])} /></section>
      <section><h2>Quiet partners</h2>{r.quiet.length === 0 ? <Empty>Everyone was active in the last 60 days.</Empty> : <ul className="todo">{r.quiet.map((p: Row) => <li key={p.id}><Link href={`/desk/organizations/${p.id}`}>{p.name}</Link><small>{p.last_active ? `Last active ${day(p.last_active)}` : 'Never active'}</small></li>)}</ul>}</section>
      <section><h2>Why deals were lost</h2><Lengths empty="No lost deals." rows={r.lost.map((l: Row) => ({ label: l.reason ?? 'Not given', value: l.deals }))} /></section>
      <section><h2>Sales assistant</h2><p>{r.assistant.uses} drafts in the last 30 days, {Number(r.assistant.tokens).toLocaleString('en-GB')} tokens.</p></section></div></div>
    <ReportEmails />
    <Exports base="" lists={[['invoices', 'Invoices'], ['payables', 'Amounts owed'], ['payouts', 'Payouts'], ['ledger', 'Accounting entries'], ['leads', 'Leads']]} /></>
}
