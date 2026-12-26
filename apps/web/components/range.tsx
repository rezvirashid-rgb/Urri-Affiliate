import type { ReactNode } from 'react'

/** The dates a report covers. A plain form, so the choice is part of the address. */
export function RangeForm({ from, to, children }: { from?: string; to?: string | null; children?: ReactNode }) {
  return <form className="filters"><label>From<input type="date" name="from" defaultValue={from} /></label><label>To<input type="date" name="to" defaultValue={to ?? ''} /></label>{children}<button className="button quiet">Show</button></form>
}

/** Common stretches of time, as links, so that each has its own address. */
export function Presets({ from }: { from?: string }) {
  const now = new Date(), y = now.getUTCFullYear(), m = now.getUTCMonth(), iso = (d: Date) => d.toISOString().slice(0, 10)
  const starts = [['Last 30 days', new Date(now.getTime() - 30 * 86_400_000)], ['This month', new Date(Date.UTC(y, m, 1))], ['This quarter', new Date(Date.UTC(y, m - (m % 3), 1))], ['This year', new Date(Date.UTC(y, 0, 1))]] as const
  return <nav className="chips presets" aria-label="Common dates">{starts.map(([label, start]) => <a key={label} href={`?from=${iso(start)}&to=${iso(now)}`} aria-current={from === iso(start) ? 'true' : undefined}>{label}</a>)}<a href="?" aria-current={from ? undefined : 'true'}>Everything</a></nav>
}

/** The chosen dates, kept when a report is downloaded. */
export const rangeQuery = (q: Record<string, string | undefined>) => new URLSearchParams(Object.entries(q).filter((x): x is [string, string] => !!x[1] && (x[0] === 'from' || x[0] === 'to'))).toString()
