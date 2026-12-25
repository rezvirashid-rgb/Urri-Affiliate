'use client'
import { useState, useTransition } from 'react'
import { checkInvites, type InviteList } from '@/lib/invites.ts'

export function InviteSheet({ roles }: { roles: Array<{ key: string; label: string }> }) {
  const [sheet, setSheet] = useState(''), [result, setResult] = useState<InviteList>({}), [busy, start] = useTransition()
  const run = (send: boolean) => start(async () => setResult(await checkInvites(sheet, send)))
  const change = (text: string) => { setSheet(text); setResult({}) }
  const rows = result.rows ?? [], bad = rows.filter((r) => r.errors.length).length, label = (key: string) => roles.find((r) => r.key === key)?.label ?? ''
  return <div className="form">
    <div className="field wide"><label><span>CSV file</span><input type="file" accept=".csv,.tsv,.txt,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) change(await f.text()) }} /></label><small>In Excel or Google Sheets, save or download the sheet as CSV</small></div>
    <div className="field wide"><label><span>Or paste the cells here</span><textarea rows={6} value={sheet} onChange={(e) => change(e.target.value)} spellCheck={false} /></label><small>One person on each line: email, then role. Without a role they join as a team member.</small></div>
    <div className="form-end"><button type="button" className="button" disabled={busy || !sheet.trim()} onClick={() => run(false)}>{busy ? 'Working…' : 'Check the list'}</button>
      <p role="status" className={result.error || bad ? 'said error' : 'said'}>{result.error ?? (result.sent ? `${result.sent} invitations sent by email.` : rows.length ? (bad ? `${bad} of ${rows.length} rows need a change. Nothing was sent.` : `All ${rows.length} rows are ready.`) : '')}</p></div>
    {rows.length > 0 && !result.sent && <div className="wide scroll"><table><thead><tr><th>Row</th><th>Email</th><th>Role</th><th>Result</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.line}><td data-label="Row">{r.line}</td><td data-label="Email">{r.email}</td><td data-label="Role">{label(r.role)}</td>
        <td data-label="Result">{r.errors.length ? <ul className="late">{r.errors.map((e) => <li key={e}>{e}</li>)}</ul> : <span className="status good">Ready</span>}</td></tr>)}</tbody></table></div>}
    {rows.length > 0 && !bad && !result.sent && <div className="form-end"><button type="button" className="button" disabled={busy} onClick={() => run(true)}>Send {rows.length} {rows.length === 1 ? 'invitation' : 'invitations'}</button></div>}
  </div>
}
