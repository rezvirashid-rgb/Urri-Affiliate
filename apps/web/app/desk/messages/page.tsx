import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { Empty, Head, moment } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const FOUND: Record<string, string> = { supplier_name: 'company name', email: 'email', phone: 'phone number', link: 'link' }
export default async function Held() {
  const messages = await load<Row[]>('/desk/messages')
  return <><Head title="Held messages">These contain a contact detail or a company name. Edit them if needed, then deliver or block.</Head>
    {messages.length === 0 ? <Empty>No messages are held.</Empty> : <ul className="review">{messages.map((m) => <li key={m.id}>
      <div className="title"><h2>{m.sender}, {m.sender_org}</h2><small><Link href={`/desk/deals/${m.opportunity_id}`}>{m.deal_ref}</Link>, {m.product_name}, {moment(m.created_at)}</small></div>
      <p>Found: {m.findings.map((f: Row) => `${FOUND[f.kind]} "${f.match}"`).join(', ')}</p>
      <Form to={{ path: `/desk/messages/${m.id}/release`, done: 'Delivered' }} submit="Deliver message"><Field label="Message as it will be delivered" wide><textarea name="body" rows={4} defaultValue={m.body} required /></Field></Form>
      <Open label="Block it instead"><Form to={{ path: `/desk/messages/${m.id}/block` }} submit="Block message" danger /></Open>
    </li>)}</ul>}</>
}
