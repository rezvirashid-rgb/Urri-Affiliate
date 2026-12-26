import Link from 'next/link'
import { QuoteDecision } from '@/components/deal.tsx'
import { countryName, day, Empty, Head, Money, Status, Table, Older } from '@/components/ui.tsx'
import { active, Filters, nothing } from '@/components/filters.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Quotes({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const params = await searchParams, page = Math.max(1, Number(params.page) || 1)
  const choices = [{ name: 'status', label: 'Status', options: [['waiting_approval', 'Waiting approval'], ['sent', 'Sent'], ['accepted', 'Accepted'], ['declined', 'Declined'], ['expired', 'Expired']] as Array<[string, string]> }], on = active(params, choices)
  const quotes = await load<Row[]>(`/desk/quotes?${new URLSearchParams({ ...on, page: String(page) })}`), waiting = quotes.filter((q) => q.status === 'waiting_approval'), rest = quotes.filter((q) => q.status !== 'waiting_approval')
  return <><Head title="Quotes" />
    <Filters path="/desk/quotes" on={on} choices={choices} search="Customer, number, product or maker" />
    <section><h2>Need your decision</h2>{waiting.length === 0 ? <Empty>No quote is waiting.</Empty> : <ul className="review">{waiting.map((q) => <li key={q.id}><div className="title"><h3><Link href={`/desk/deals/${q.opportunity_id}`}>{q.ref}</Link></h3><small>{q.customer_name}, {countryName(q.country)}, {q.product_name}, made by {q.author}, {q.org_name}</small></div>
      <p>{q.lines.map((l: Row) => `${l.quantity} × ${l.name}`).join(', ')}. <Money v={q.base_minor} c={q.currency} /> before tax{q.discount_bps ? `, ${q.discount_bps / 100}% off` : ''}</p><p><strong>Check:</strong> {q.approval_reasons.join(', ')}</p><details className="open"><summary>Read the text</summary><div><p className="pre">{q.scope}</p><p className="pre">{q.terms}</p></div></details><QuoteDecision q={q} /></li>)}</ul>}</section>
    <section><h2>All quotes</h2>{rest.length === 0 && Object.keys(on).length > 0 ? <Empty>{nothing(on, '/desk/quotes', '')}</Empty> : <Table cols={['Quote', 'Customer', 'Made by', 'Status', 'Valid until', { label: 'Before tax', num: true }]} empty="No quotes yet." rows={rest.map((q) => [<><Link href={`/desk/deals/${q.opportunity_id}`}>{q.ref}</Link><small>Version {q.version}</small></>, <>{q.customer_name}<small>{q.product_name}</small></>, q.org_name, <><Status v={q.status} />{q.decline_reason && <small>{q.decline_reason}</small>}{q.accepted_name && <small>By {q.accepted_name}</small>}</>, day(q.valid_until), <Money key="m" v={q.base_minor} c={q.currency} />])} />}</section><Older path="/desk/quotes" page={page} count={quotes.length} keep={on} /></>
}
