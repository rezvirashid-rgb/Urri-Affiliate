'use client'
import { useState } from 'react'
import { readExcel } from '@/lib/invites.ts'

/** A list from Excel or CSV. An Excel file is read on the server and shown as text. */
export function SheetFile({ onText, bare, required }: { onText: (text: string) => void; /** Inside a field of its own. */ bare?: boolean; required?: boolean }) {
  const [error, setError] = useState('')
  const read = async (f: File) => {
    setError('')
    if (!/\.xlsx$/i.test(f.name)) return onText(await f.text())
    const bytes = new Uint8Array(await f.arrayBuffer())
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    const r = await readExcel(btoa(binary))
    if (r.error) setError(r.error); else onText(r.sheet ?? '')
  }
  const input = <input type="file" required={required} accept=".xlsx,.csv,.tsv,.txt,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f) }} />, said = error && <small className="late">{error}</small>
  return bare ? <>{input}{said}</> : <div className="field wide"><label><span>Excel or CSV file</span>{input}</label>{said}</div>
}
