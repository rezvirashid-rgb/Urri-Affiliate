'use client'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'

const PER_PAGE = 25
/** What a cell is worth when sorting: an amount or a date when it reads like one, otherwise its words. */
function worth(text: string): number | string {
  const amount = /^(?:[A-Z]{3}\s)?(-?[\d,]+(?:\.\d+)?)%?$/.exec(text)
  if (amount) return Number(amount[1]!.replace(/,/g, ''))
  const day = /^\d{1,2} [A-Z][a-z]+ \d{4}/.exec(text)
  return day ? Date.parse(day[0].replace('Sept', 'Sep')) : text.toLowerCase()
}

/** Longer tables can be sorted by any column and are shown a page at a time. */
export function DataTable({ cols, num, rows, keys }: { cols: string[]; num: boolean[]; rows: ReactNode[][]; keys?: string[] }) {
  const body = useRef<HTMLTableSectionElement>(null)
  const [sort, setSort] = useState<{ col: number; up: boolean; order: string[] }>(), [page, setPage] = useState(0)
  const all = rows.map((cells, i) => ({ cells, key: keys?.[i] ?? String(i) }))
  // A sorted list keeps its order when the data is refreshed. Anything new goes to the end.
  const place = (key: string) => { const at = sort!.order.indexOf(key); return at < 0 ? sort!.order.length : at }
  const list = sort ? [...all].sort((a, b) => place(a.key) - place(b.key)) : all
  const last = Math.max(0, Math.ceil(list.length / PER_PAGE) - 1), at = Math.min(page, last)

  const by = (col: number) => {
    const up = sort?.col === col ? !sort.up : true
    // Every row is in the page, so their words can be read; other pages are only hidden.
    const read = [...body.current!.rows].map((tr) => ({ key: tr.dataset.key!, v: worth(tr.cells[col]!.textContent!.trim()) }))
    read.sort((a, b) => (typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v))) * (up ? 1 : -1))
    setSort({ col, up, order: read.map((r) => r.key) }); setPage(0)
  }
  const sortable = rows.length > 5
  return <>
    <div className="scroll" role="region" tabIndex={0} aria-label={`Table: ${cols.join(', ')}`}><table>
      <thead><tr>{cols.map((c, i) => <th key={i} className={num[i] ? 'num' : ''} aria-sort={sort?.col === i ? (sort.up ? 'ascending' : 'descending') : undefined}>
        {sortable && c ? <button type="button" className="sort" onClick={() => by(i)}>{c}{sort?.col === i && (sort.up ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />)}</button> : c}</th>)}</tr></thead>
      <tbody ref={body}>{list.map((r, i) => <tr key={r.key} data-key={r.key} hidden={Math.floor(i / PER_PAGE) !== at}>{r.cells.map((cell, j) => <td key={j} data-label={cols[j]} className={num[j] ? 'num' : ''}>{cell}</td>)}</tr>)}</tbody>
    </table></div>
    {last > 0 && <nav className="paging" aria-label="Pages of this table">
      <button type="button" className="button quiet" disabled={at === 0} onClick={() => setPage(at - 1)}>Previous</button>
      <span>{at * PER_PAGE + 1} to {Math.min(list.length, (at + 1) * PER_PAGE)} of {list.length}</span>
      <button type="button" className="button quiet" disabled={at === last} onClick={() => setPage(at + 1)}>Next</button></nav>}
  </>
}
