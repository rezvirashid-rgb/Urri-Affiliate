import type { ReactNode } from 'react'

/** The dates a report covers. A plain form, so the choice is part of the address. */
export function RangeForm({ from, to, children }: { from?: string; to?: string | null; children?: ReactNode }) {
  return <form className="filters"><label>From<input type="date" name="from" defaultValue={from} /></label><label>To<input type="date" name="to" defaultValue={to ?? ''} /></label>{children}<button className="button quiet">Show</button></form>
}

/** The chosen dates, kept when a report is downloaded. */
export const rangeQuery = (q: Record<string, string | undefined>) => new URLSearchParams(Object.entries(q).filter((x): x is [string, string] => !!x[1] && (x[0] === 'from' || x[0] === 'to'))).toString()
