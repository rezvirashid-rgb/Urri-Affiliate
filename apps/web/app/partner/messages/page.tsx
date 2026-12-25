import { Field, Form, Open } from '@/components/form.tsx'
import { Head, Inbox } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Messages() {
  const items = await load<Row[]>('/partner/messages')
  return <><Head title="Messages">Everything between you, your customers and our team. Customers can answer by email.</Head>
    <Open label="Write to our team"><Form to={{ path: '/partner/messages', next: '/partner/messages/:id' }} submit="Send message"><Field label="Subject" wide><input name="subject" maxLength={150} required /></Field><Field label="Message" wide><textarea name="body" rows={4} required /></Field></Form></Open>
    <Inbox items={items} base="/partner/messages" empty="No messages yet. To write to a customer, open the deal." note={(c) => (c.kind === 'team' ? 'With our team' : `With ${[c.contact_name, c.customer_name].filter(Boolean).join(', ')}`)} /></>
}
