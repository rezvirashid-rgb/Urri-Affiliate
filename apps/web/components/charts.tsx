import type { Row } from '@/lib/api.ts'
import { Empty, amountOf } from './ui.tsx'

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' })
const LONG = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const at = (m: string) => new Date(`${m}-01T00:00:00Z`)
const short = (minor: number, currency: string) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(minor / (currency === 'JPY' ? 1 : 100))

/** The last twelve months, so quiet months show as gaps instead of disappearing. */
function twelve(rows: Row[]): string[] {
  const now = new Date(), last = rows.at(-1)?.month ?? ''
  const end = at([now.toISOString().slice(0, 7), last].sort().at(-1)!)
  return Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11 + i, 1)).toISOString().slice(0, 7))
}

/** One chart for each currency: amounts in different currencies never share an axis. */
export function Months({ title, rows, empty }: { title: string; rows: Row[]; empty: string }) {
  if (rows.length === 0) return <section><h2>{title}</h2><Empty>{empty}</Empty></section>
  return <>{[...Map.groupBy(rows, (r) => r.currency as string)].map(([currency, list]) => {
    const data = twelve(list).map((m) => ({ month: m, amount: BigInt(list.find((r) => r.month === m)?.amount ?? 0) }))
    const top = data.reduce((a, d) => (d.amount > a ? d.amount : a), 1n), best = data.findIndex((d) => d.amount === top), latest = data.findLastIndex((d) => d.amount > 0n)
    return <section key={currency}><h2>{title} <small>in {currency}</small></h2>
      <div className="plot" role="img" aria-label={`${title} in ${currency} by month. The highest is ${amountOf(top, currency)} in ${LONG.format(at(data[best]!.month))}.`}>
        {data.map((d, i) => <div className="slot" key={d.month} tabIndex={0}>
          <span className="tip"><strong>{amountOf(d.amount, currency)}</strong>{LONG.format(at(d.month))}</span>
          <span className="cap">{i === best || (i === latest && Math.abs(i - best) > 1) ? short(Number(d.amount), currency) : ''}</span>
          <span className="col" style={{ height: `${d.amount > 0n ? Math.max(1, Number((d.amount * 1000n) / top) / 10) : 0}%` }} /><small>{MONTH.format(at(d.month))}</small></div>)}
      </div>
      <details className="open"><summary>Show as a table</summary><div><table><thead><tr><th>Month</th><th className="num">Amount</th></tr></thead><tbody>{data.map((d) => <tr key={d.month}><td data-label="Month">{LONG.format(at(d.month))}</td><td data-label="Amount" className="num"><span className="money">{amountOf(d.amount, currency)}</span></td></tr>)}</tbody></table></div></details>
    </section>
  })}</>
}

/** Lengths compare one number across names. Each row says its own value, so the list is also the table. */
export function Lengths({ rows, empty = 'Nothing to show yet.' }: { rows: Array<{ label: string; value: number; note?: string }>; empty?: string }) {
  if (!rows.some((r) => r.value > 0)) return <Empty>{empty}</Empty>
  const top = Math.max(...rows.map((r) => r.value))
  return <ul className="lengths">{rows.map((r) => <li key={r.label} title={`${r.label}: ${r.value}${r.note ? `. ${r.note}` : ''}`}><span>{r.label}</span><span className="lane"><span className="bar" style={{ width: `${(r.value / top) * 100}%` }} /><strong>{r.value.toLocaleString('en')}</strong></span>{r.note && <small>{r.note}</small>}</li>)}</ul>
}

const share = (a: number, all: number) => (all ? `${Math.round((a / all) * 100)}% of all leads` : undefined)
export function Funnel({ f }: { f: Row }) {
  const steps: Array<[string, number]> = [['Leads', f.leads], ['Accepted', f.accepted], ['Demo held', f.demos], ['Quote sent', f.quotes], ['Won', f.won]]
  return <Lengths empty="Leads appear here once they are registered." rows={steps.map(([label, value], i) => ({ label, value, note: i ? share(value, f.leads) : undefined }))} />
}

export function Tiles({ items }: { items: Array<[label: string, value: string | number]> }) { return <dl className="tiles">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> }
