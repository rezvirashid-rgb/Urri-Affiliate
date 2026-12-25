import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { Empty, Head, Inbox, moment } from '@/components/ui.tsx'
import { load, type Row, search } from '@/lib/api.ts'

export default async function Messages({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const q = await searchParams, all = q.show === 'all'
  const { conversations, held, emails } = await load(`/desk/messages?${search(q, 'show', 'q')}`)
  return <><Head title="Messages">Customers, partners and your team in one place. You can read and join every conversation.</Head>
    {held.length > 0 && <section><h2>Held for a check</h2><p>These may name a supplier. Edit them if needed, then deliver or block.</p><ul className="review">{held.map((m: Row) => <li key={m.id}>
      <div className="title"><h3>{[m.sender, m.sender_org].filter(Boolean).join(', ')}</h3><small><Link href={`/desk/messages/${m.conversation_id}`}>{m.subject}</Link>, {moment(m.created_at)}</small></div>
      <p>Found: {m.findings.filter((f: Row) => f.kind === 'supplier_name').map((f: Row) => `"${f.match}"`).join(', ')}</p>
      <Form to={{ path: `/desk/held/${m.id}/release`, done: 'Delivered' }} submit="Deliver message"><Field label="Message as it will be delivered" wide><textarea name="body" rows={4} defaultValue={m.body} required /></Field></Form>
      <Open label="Block it instead"><Form to={{ path: `/desk/held/${m.id}/block` }} submit="Block message" danger /></Open></li>)}</ul></section>}
    {emails.length > 0 && <section><h2>Emails to check</h2><p>Accept an email only if you know that it is real.</p><ul className="review">{emails.map((e: Row) => <li key={e.id}>
      <div className="title"><h3>{e.from_name ?? e.from_email}</h3><small>{e.from_email}, {moment(e.created_at)}</small></div>
      <p><strong>{e.reason}.</strong> {e.conversation ? <>Written to <Link href={`/desk/messages/${e.conversation_id}`}>{e.conversation}</Link>.</> : `Subject: ${e.subject}`}</p><p className="pre">{e.body || 'No text.'}</p>
      <div className="inline">{e.body && e.kind !== 'team' && <Form to={{ path: `/desk/emails/${e.id}/accept`, next: '/desk/messages/:id' }} submit={e.conversation ? 'Add it to the conversation' : 'Accept as a new question'} />}<Form to={{ path: `/desk/emails/${e.id}/dismiss` }} submit="Dismiss" quiet /></div></li>)}</ul></section>}
    <section><h2>{all ? 'All conversations' : 'Waiting for your answer'}</h2>
      <form className="filters" action="/desk/messages"><Field label="Show"><select name="show" defaultValue={q.show ?? 'open'}><option value="open">Waiting for your answer</option><option value="all">All conversations</option></select></Field><Field label="Search"><input name="q" type="search" defaultValue={q.q} /></Field><button className="button quiet">Show</button></form>
      {conversations.length === 0 && !all && !q.q ? <Empty>Nobody is waiting. <Link href="/desk/messages?show=all">See all conversations</Link>.</Empty> : <Inbox items={conversations.map((c: Row) => ({ ...c, mine: false, sender: c.sender_kind === 'platform' ? 'Your team' : c.sender }))} base="/desk/messages" empty="No conversation matches." note={(c) => (c.kind === 'team' ? `With ${c.partner_name}` : `${[c.contact_name, c.customer_name].filter(Boolean).join(', ')}${c.direct ? ', your own customer' : c.partner_name ? `, with ${c.partner_name}` : ', no partner yet'}`)} />}</section></>
}
