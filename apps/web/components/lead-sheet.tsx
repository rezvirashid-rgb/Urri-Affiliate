'use client'
import { useState, useTransition } from 'react'
import { checkLeadSheet, type LeadSheet } from '@/lib/sheet.ts'

const HEADINGS = 'product,company,country,website,contact name,contact email,phone,requirement,consent'

/** Preview first, then submit. Rows with a fault are left out and listed, so the good ones still go in. */
export function LeadUpload() {
  const [sheet, setSheet] = useState(''), [result, setResult] = useState<LeadSheet>({}), [sent, setSent] = useState(false), [busy, start] = useTransition()
  const run = (submit: boolean) => start(async () => { setResult(await checkLeadSheet(sheet, submit)); setSent(submit) })
  const change = (text: string) => { setSheet(text); setResult({}); setSent(false) }
  const rows = result.rows ?? [], good = rows.filter((r) => !r.errors.length).length
  return <div className="form">
    <div className="field wide"><label><span>CSV file</span><input type="file" accept=".csv,.tsv,.txt,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) change(await f.text()) }} /></label><small>In Excel or Google Sheets, save or download the sheet as CSV</small></div>
    <div className="field wide"><label><span>Or paste the cells here</span><textarea rows={7} value={sheet} onChange={(e) => change(e.target.value)} spellCheck={false} /></label><small>The first row holds the headings: {HEADINGS.replace(/,/g, ', ')}. Country is a two-letter code such as BD. Write yes under consent only if the person agreed to be contacted.</small></div>
    <div className="form-end"><button type="button" className="button" disabled={busy || !sheet.trim()} onClick={() => run(false)}>{busy ? 'Working…' : 'Preview'}</button>
      <p role="status" className={result.error ? 'said error' : 'said'}>{result.error ?? (sent ? `${result.added} submitted, ${rows.length - (result.added ?? 0)} left out.` : rows.length ? `${good} of ${rows.length} rows are ready.` : '')}</p></div>
    {rows.length > 0 && <div className="wide scroll"><table><thead><tr><th>Row</th><th>Company</th><th>Result</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.line}><td data-label="Row">{r.line}</td><td data-label="Company">{r.company}</td><td data-label="Result">{r.errors.length ? <ul className="late">{r.errors.map((e) => <li key={e}>{e}</li>)}</ul> : <span className="status good">{r.ref ?? 'Ready'}</span>}</td></tr>)}</tbody></table></div>}
    {!sent && good > 0 && <div className="form-end"><button type="button" className="button" disabled={busy} onClick={() => run(true)}>Submit {good} {good === 1 ? 'referral' : 'referrals'}</button></div>}
  </div>
}
