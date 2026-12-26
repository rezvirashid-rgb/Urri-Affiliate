import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { PROSPECT, ProspectFields } from '@/components/prospect.tsx'
import { AddTask, Choices, countryName, day, DealFacts, Empty, Head, Inbox, label, Status, Todo } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const ROLES: Array<[string, string]> = [['unknown', 'Not known'], ['decision_maker', 'Decides'], ['influencer', 'Influences'], ['technical', 'Checks the technical side'], ['finance', 'Handles the money'], ['user', 'Will use it']]
function Contact({ c }: { c?: Row }) {
  return <>{c && <input type="hidden" name="id" value={c.id} />}<Field label="Name"><input name="name" defaultValue={c?.name} required /></Field><Field label="Job title"><input name="title" defaultValue={c?.title ?? ''} /></Field><Field label="Email"><input name="email" type="email" defaultValue={c?.email ?? ''} /></Field><Field label="Phone"><input name="phone" type="tel" defaultValue={c?.phone ?? ''} /></Field>
    <Field label="Role in buying"><select name="buyingRole" defaultValue={c?.buying_role ?? 'unknown'}><Choices from={ROLES} /></select></Field><Field label="Prefers"><select name="preferredChannel" defaultValue={c?.preferred_channel ?? ''}><option value="">Not known</option><Choices from={[['email', 'Email'], ['phone', 'Phone'], ['whatsapp', 'WhatsApp'], ['meeting', 'Meeting']]} /></select></Field>
    <label className="check wide"><input type="checkbox" name="consent:bool" defaultChecked={c?.consent} /><span>This person agreed that I may contact them.</span></label></>
}
export default async function Customer({ params }: { params: Promise<{ id: string }> }) {
  const { prospect: p, contacts, leads, tasks, products, team, conversations } = await load(`/partner/prospects/${encodeURIComponent((await params).id)}`)
  const base = `/partner/prospects/${p.id}`
  return <><Head crumbs={[['Customers', '/partner/customers']]} title={p.name}>{[countryName(p.country), p.city, p.industry, p.size].filter(Boolean).join(', ')}</Head>
    <Form to={{ method: 'PUT', path: `${base}/status`, done: 'Saved' }} submit="Save status" quiet><Field label="Status"><select name="status" defaultValue={p.status}><Choices from={PROSPECT} /></select></Field></Form>
    <div className="split"><div>
      <section><h2>People</h2>{contacts.length === 0 ? <Empty>Nobody yet.</Empty> : <ul className="review">{contacts.map((c: Row) => <li key={c.id}><div className="title"><h3>{c.name}</h3><small>{[c.title, ROLES.find(([k]) => k !== 'unknown' && k === c.buying_role)?.[1]].filter(Boolean).join(', ')}</small></div>
        {c.consent ? <p className="moves">{c.email && <a href={`mailto:${c.email}`}>{c.email}</a>}{c.phone && <><a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>{c.phone}</a><a href={`https://wa.me/${c.phone.replace(/\D/g, '')}`} rel="noreferrer">WhatsApp</a></>}</p> : <p><small>Ask for permission before you contact this person.</small></p>}
        <div className="moves"><Open label="Edit"><Form to={{ path: `${base}/contacts`, done: 'Saved' }} submit="Save person"><Contact c={c} /></Form><Form to={{ method: 'DELETE', path: `/partner/contacts/${c.id}`, done: 'Removed' }} submit="Remove person" danger /></Open></div></li>)}</ul>}
        <Open label="Add a person"><Form to={{ path: `${base}/contacts`, done: 'Added' }} submit="Add person"><Contact /></Form></Open></section>
      {conversations.length > 0 && <section><h2>Messages</h2><Inbox items={conversations} base="/partner/messages" empty="" /></section>}
      <section><h2>Leads</h2>{leads.length === 0 ? <Empty>Not registered yet.</Empty> : <ul className="todo">{leads.map((l: Row) => <li key={l.id}>{l.deal_id ? <Link href={`/partner/deals/${l.deal_id}`}>{l.product_name}</Link> : <span>{l.product_name}</span>}<Status v={l.status} label={l.status === 'submitted' ? 'Under review' : undefined} /></li>)}</ul>}
        {contacts.length > 0 && products.length > 0 ? <Open label="Register as a lead"><Form to={{ path: '/partner/leads', done: 'Lead registered. You will see the decision under Leads.' }} submit="Register lead"><input type="hidden" name="prospectId" value={p.id} /><input type="hidden" name="companyName" value={p.name} /><input type="hidden" name="country" value={p.country} />{(['website', 'industry'] as const).map((k) => p[k] && <input key={k} type="hidden" name={k} value={p[k]} />)}{p.reg_no && <input type="hidden" name="regNo" value={p.reg_no} />}{p.size && <input type="hidden" name="companySize" value={p.size} />}{p.origin && <input type="hidden" name="origin" value={p.origin} />}
          <Field label="Product"><select name="productId" defaultValue={p.product_id ?? undefined}>{products.map((x: Row) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label="Contact person"><input name="contactName" defaultValue={contacts[0].name} required /></Field><Field label="Contact email"><input name="contactEmail" type="email" defaultValue={contacts[0].email ?? ''} required /></Field><Field label="Contact phone"><input name="contactPhone" type="tel" defaultValue={contacts[0].phone ?? ''} /></Field>
          <Field label="Expected value" hint="In the currency of the product"><input name="expectedValue" inputMode="decimal" /></Field><Field label="Likely to close on"><input name="expectedClose" type="date" /></Field>
          <Field label="What they need" wide><textarea name="requirement" rows={3} defaultValue={p.requirement ?? ''} required /></Field>
          <label className="check wide"><input type="checkbox" name="consent:bool" required /><span>The customer agreed that I share these details to discuss this product.</span></label></Form></Open> : <p><small>{products.length ? 'Add a person first, then register this business as a lead.' : <><Link href="/partner/products">Choose a product to sell</Link> first.</>}</small></p>}</section>
      <section><h2>Tasks</h2><Todo tasks={tasks} base="/account/tasks" hrefOf={() => `/partner/customers/${p.id}`} /><AddTask path="/account/tasks" team={team}><input type="hidden" name="prospectId" value={p.id} /></AddTask></section>
    </div><div>
      <DealFacts rows={[['Needs', p.requirement], ['Interested in', p.product_slug ? <Link href={`/partner/products/${p.product_slug}`}>{p.product_name}</Link> : p.product_name], ['Budget', p.budget], ['When', p.timeline], ['Where you met', p.origin && label(p.origin)], ['Website', p.website], ['Looked after by', p.owner], ['Notes', p.notes], ['Added', day(p.created_at)]]} />
      <Open label="Edit details"><Form to={{ method: 'PUT', path: base, done: 'Saved' }} submit="Save details"><ProspectFields p={p} products={products} team={team} /></Form></Open></div></div></>
}
