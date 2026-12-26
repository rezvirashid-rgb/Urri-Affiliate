import { Field, Form, Open } from './form.tsx'
import { day, Status, Table } from './ui.tsx'
import type { Row } from '@/lib/api.ts'

/** Sending a PDF to the customer to sign, where DocuSign is switched on. */
export function Signing({ deal, ready, requests }: { deal: string; ready: boolean; requests: Row[] }) {
  if (!ready && requests.length === 0) return null
  return <section><h2>Signatures</h2>{requests.length > 0 && <Table cols={['Document', 'Sent', 'Status']} empty="" rows={requests.map((r) => [r.label, day(r.created_at), <Status key="s" v={r.status} />])} />}
    {ready && <Open label="Send for signature"><Form to={{ path: `/work/deals/${deal}/signatures`, done: 'Sent to the customer' }} submit="Send"><Field label="PDF to sign" wide><input type="file" name="_:file" accept="application/pdf" required /></Field></Form></Open>}</section>
}
