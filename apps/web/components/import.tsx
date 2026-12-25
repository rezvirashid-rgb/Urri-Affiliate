'use client'
import { useState, useTransition } from 'react'
import Link from 'next/link'
import { checkImport, type ImportResult } from '@/lib/import.ts'

/** Checks a sheet first and shows every fault. Only a sheet without faults can be added. */
export function ImportSheet() {
  const [table, setTable] = useState(''), [result, setResult] = useState<ImportResult>({}), [busy, start] = useTransition()
  const run = (save: boolean) => start(async () => setResult(await checkImport(table, save)))
  const change = (text: string) => { setTable(text); setResult({}) }
  const rows = result.rows ?? [], bad = rows.filter((r) => r.errors.length).length
  return <div className="form">
    <div className="field wide"><label><span>CSV file</span><input type="file" accept=".csv,.tsv,.txt,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) change(await f.text()) }} /></label><small>In Excel or Google Sheets, save or download the sheet as CSV</small></div>
    <div className="field wide"><label><span>Or paste the cells here</span><textarea rows={7} value={table} onChange={(e) => change(e.target.value)} spellCheck={false} /></label><small>Copy them in your spreadsheet together with the heading row</small></div>
    <div className="form-end"><button type="button" className="button" disabled={busy || !table.trim()} onClick={() => run(false)}>{busy ? 'Working…' : 'Check the sheet'}</button>
      <p role="status" className={result.error || bad ? 'said error' : 'said'}>{result.error ?? (result.saved ? `${rows.length} added as drafts.` : rows.length ? (bad ? `${bad} of ${rows.length} rows need a change. Nothing was added.` : `All ${rows.length} rows are ready.`) : '')}</p></div>
    {result.saved && <p className="wide"><Link href="/desk/products">See them under Products</Link>. Partners see a product after you publish it.</p>}
    {rows.length > 0 && !result.saved && <div className="wide scroll"><table><thead><tr><th>Row</th><th>Product</th><th>Supplier</th><th className="num">Cost</th><th className="num">Price</th><th>Result</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.line}><td data-label="Row">{r.line}</td><td data-label="Product">{r.name}</td><td data-label="Supplier">{r.supplier}</td><td data-label="Cost" className="num">{r.currency} {r.cost}</td><td data-label="Price" className="num">{r.currency} {r.price}</td>
        <td data-label="Result">{r.errors.length ? <ul className="late">{r.errors.map((e) => <li key={e}>{e}</li>)}</ul> : <span className="status good">Ready</span>}</td></tr>)}</tbody></table></div>}
    {rows.length > 0 && !bad && !result.saved && <div className="form-end"><button type="button" className="button" disabled={busy} onClick={() => run(true)}>Add {rows.length} {rows.length === 1 ? 'product' : 'products'} as drafts</button></div>}
  </div>
}
