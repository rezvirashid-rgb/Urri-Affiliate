import Link from 'next/link'
import { Field, Form } from '@/components/form.tsx'
import { forDesk } from '@/components/talk.ts'
import { CountrySelect, Head, Thread } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Conversation({ params }: { params: Promise<{ id: string }> }) {
  const path = `/desk/messages/${encodeURIComponent((await params).id)}`, { conversation: c, messages, mailed, products } = await load(path)
  const customer = c.kind === 'customer', partner = c.direct ? null : c.partner_name
  return <><p><Link href="/desk/messages">All messages</Link></p>
    <Head crumbs={[['Messages', '/desk/messages']]} title={c.subject}>{customer ? `${[c.contact_name, c.customer_name, c.contact_email].filter(Boolean).join(', ')}${partner ? `, with ${partner}` : ''}` : `With ${partner}`}</Head>
    {(c.opportunity_id || c.enquiry_id) && <p><Link href={c.opportunity_id ? `/desk/deals/${c.opportunity_id}` : '/desk/enquiries'}>{c.opportunity_id ? `Open deal ${c.deal_ref}` : partner ? `Open enquiry ${c.enquiry_ref}` : `Choose who handles enquiry ${c.enquiry_ref}`}</Link></p>}
    {customer && !mailed && <p className="notice">This customer asked not to be emailed. They see your message only on their own page.</p>}
    <Thread messages={messages.map(forDesk)} path={path} hint={customer ? `${partner ? `The customer and ${partner} read this.` : 'The customer reads this.'}${mailed ? ' It is also sent by email.' : ''}` : 'Only this partner and your team read this.'} />
    {customer && !c.enquiry_id && !c.opportunity_id && products.length > 0 && <section><h2>Make it an enquiry</h2><p>This came by email. Say what it is about, then handle it yourself or give it to a partner.</p>
      <Form to={{ path: `${path}/enquiry`, next: '/desk/enquiries' }} submit="Create enquiry"><Field label="Product" wide><select name="product">{products.map((p: Row) => <option key={p.slug} value={p.slug}>{p.name}</option>)}</select></Field><Field label="Company"><input name="companyName" required /></Field><Field label="Country"><CountrySelect /></Field><Field label="Contact person"><input name="contactName" defaultValue={c.contact_name} required /></Field></Form></section>}</>
}
