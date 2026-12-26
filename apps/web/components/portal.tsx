import { MoreUsers } from './more.tsx'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { Book, freeTimes, Meeting } from '@/components/booking.tsx'
import { PURPOSES } from '@/components/deal.tsx'
import { Field, Form, Open } from '@/components/form.tsx'
import { Enquire } from '@/components/front.tsx'
import { amountOf, billing, Choices, day, Empty, Head, Inbox, Money, Stars, Status, Steps, Table } from '@/components/ui.tsx'
import { load, PLATFORM, type Row } from '@/lib/api.ts'

const KINDS: Array<[string, string]> = [['support', 'Help with my order'], ['renewal', 'My renewal'], ['privacy', 'My personal data'], ['other', 'Something else']]
/** The customer says what they want. The team answers and changes the order, so nothing stops by accident. */
function Change({ api, here, o, asked }: { api: string; here: string; o: Row; asked?: Row }) {
  if (asked) return <p>You asked us to change or stop this. <Link href={`${here}/support/${asked.id}`}>See the answer</Link></p>
  return <Open label="Change or cancel"><Form to={{ path: `${api}/tickets`, next: `${here}/support/:id` }} submit="Send request"><input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="subject" value={`${o.product_name}, ${o.ref}`} />
    <Field label="What would you like?"><select name="kind"><option value="expansion">More users, quantity or features</option><option value="change">Change something</option><option value="cancel">Cancel</option></select></Field>
    <Field label="Tell us more" hint="For a cancellation, the reason and the date" wide><textarea name="body" rows={3} required /></Field></Form></Open>
}
const CHANNEL: Record<string, string> = { email: 'Email', phone: 'Phone', whatsapp: 'WhatsApp' }
function Rate({ path }: { path: string }) {
  return <Open label="Rate it"><Form to={{ path, done: 'Thank you' }} submit="Send rating"><fieldset className="rate wide"><legend>Stars, 5 is best</legend>{[1, 2, 3, 4, 5].map((n) => <label key={n} className="check"><input type="radio" name="stars:int" value={n} required />{n}</label>)}</fieldset><Field label="Comment" wide><textarea name="comment" rows={2} /></Field></Form></Open>
}
function Recommend({ path }: { path: string }) {
  return <Open label="Would you recommend us?"><Form to={{ path, done: 'Thank you' }} submit="Send answer"><Field label="How likely, from 0 (not at all) to 10 (certainly)"><select name="score:int" required defaultValue=""><option value="" disabled>Choose</option>{Array.from({ length: 11 }, (_, n) => <option key={n} value={n}>{n}</option>)}</select></Field>
    <Field label="Why?" wide><textarea name="comment" rows={3} /></Field></Form></Open>
}
/** Where a customer's pages are: under their private link, or under their account. */
export const placeOf = (token: string) => (token === 'me' ? '/my' : `/c/${token}`)
/** Starts a message about something the customer bought or is buying. */
export function Write({ api, here, deals }: { api: string; here: string; deals: Row[] }) {
  return <Open label="Write a message"><Form to={{ path: `${api}/messages`, next: `${here}/messages/:id` }} submit="Send message">{deals.length > 1 ? <Field label="About" wide><select name="dealId">{deals.map((d) => <option key={d.id} value={d.id}>{d.product_name}, {d.ref}</option>)}</select></Field> : <input type="hidden" name="dealId" value={deals[0]!.id} />}<Field label="Message" wide><textarea name="body" rows={3} required /></Field></Form></Open>
}
/** Everything a customer bought or is buying. The same for a private link and for an account (`me`). */
export async function Portal({ token, top, after }: { token: string; top?: ReactNode; /** Shown below what is waiting. */ after?: ReactNode }) {
  const mine = token === 'me', here = placeOf(token), api = `/portal/${token}`
  const [p, kinds, progress] = await Promise.all([load(api), freeTimes(), load(`${api}/progress`)])
  const customer = p.deals[0]?.customer_name, advisor = p.deals[0]
  const quotes = p.quotes.filter((q: Row) => q.status === 'sent' || q.status === 'viewed'), unpaid = p.invoices.filter((i: Row) => i.status === 'open')
  const steps = p.steps.filter((s: Row) => s.yours && !s.done_at), demos = p.demos.filter((d: Row) => d.status === 'completed' && !d.rating)
  const todo: Array<[string, string]> = [...quotes.map((q: Row) => [`${here}/quotes/${q.id}`, `Read and answer quote ${q.ref}`]), ...unpaid.map((i: Row) => [`${here}/invoices/${i.id}`, `Pay invoice ${i.ref}, ${amountOf(i.total_minor, i.currency)}, due ${day(i.due_at)}`]), ...(steps.length ? [['#orders', `Finish ${steps.length} setup ${steps.length === 1 ? 'step' : 'steps'}`]] : []), ...(demos.length ? [['#demos', 'Rate your demo']] : [])] as Array<[string, string]>
  return <>
    {top}{mine && p.deals.length === 0 && after}{mine && p.deals.length === 0 ? p.demos.length > 0 && <section id="demos"><h2>Your meetings</h2><ul className="review">{p.demos.map((d: Row) => <li key={d.id}><Meeting m={d} api={`${api}/demos/${d.id}`} calendar={`${api}/demos/${d.id}/calendar`} kinds={kinds} /></li>)}</ul></section> : <>{!mine && <Head title={customer ? `Hello, ${customer}` : 'Your orders'}>{advisor && <>Your advisor is {advisor.partner_name}{advisor.partner_email && <>, <a href={`mailto:${advisor.partner_email}`}>{advisor.partner_email}</a></>}. This page is private. Share its address only with people in your company.</>}</Head>}
    {mine && <p>Your advisor is {advisor.partner_name}{advisor.partner_email && <>, <a href={`mailto:${advisor.partner_email}`}>{advisor.partner_email}</a></>}.</p>}
    {p.managers.length > 0 && p.managers[0].name !== advisor?.partner_contact && <p>{p.managers.map((m: Row) => m.name).join(' and ')} at {PLATFORM} looks after your account.</p>}
    <section><h2>Waiting for you</h2>{todo.length === 0 ? <Empty>Nothing is waiting for you.</Empty> : <ul className="todo">{todo.map(([href, text]) => <li key={href + text}>{href.startsWith('#') ? <a href={href}>{text}</a> : <Link href={href}>{text}</Link>}</li>)}</ul>}</section>
    {after}
    <div className="split"><div>
      {progress.items.length > 0 && <section id="progress"><h2>Cancellations and refunds</h2><ul className="review">{progress.items.map((x: Row, i: number) => <li key={i}><h3>{x.title}</h3>
        <ol className="notes">{x.steps.map((s: Row) => <li key={s.label}><span>{s.label}</span> <small>{s.at ? day(s.at) : 'Not yet'}</small></li>)}</ol>{x.note && <p>{x.note}</p>}</li>)}</ul></section>}
      <section id="orders"><h2>Orders</h2>{p.orders.length === 0 ? <Empty>Your order starts when you accept a quote.</Empty> : <ul className="review">{p.orders.map((o: Row) => <li key={o.id}>
        <div className="title"><h3>{o.product_name}</h3><Status v={o.delivered_at ? 'delivered' : o.status} label={o.status === 'active' ? (o.delivered_at ? `Delivered ${day(o.delivered_at)}` : 'In progress') : undefined} /><small>{o.ref}, sold by {o.seller_name}</small></div>
        <p>Quantity {o.quantity}, {o.billing === 'one_time' ? 'one payment' : `billed every ${o.billing === 'monthly' ? 'month' : 'year'}`}{o.renews_at ? `, next period starts ${day(o.renews_at)}` : ''}</p>
        <Steps steps={p.steps.filter((s: Row) => s.order_id === o.id)} base={`${api}/steps`} others="we do this for you" />
        {o.status === 'active' && o.billing !== 'one_time' && <MoreUsers path={`${api}/orders/${o.id}/more`} />}
        {o.status === 'active' && o.billing !== 'one_time' && progress.addons.some((a: Row) => a.order_id === o.id) && <MoreUsers path={`${api}/orders/${o.id}/more`} addon={progress.addons.filter((a: Row) => a.order_id === o.id)} />}
        {o.status === 'active' && <Change api={api} here={here} o={o} asked={p.tickets.find((t: Row) => t.order_id === o.id && t.status !== 'resolved' && ['expansion', 'change', 'cancel'].includes(t.kind))} />}
        {o.stars ? <p>Your rating: <Stars v={o.stars} /></p> : o.delivered_at && <Rate path={`${api}/orders/${o.id}/rating`} />}{o.delivered_at && !progress.answered.includes(o.id) && <Recommend path={`${api}/orders/${o.id}/recommend`} />}</li>)}</ul>}</section>
      <section id="demos"><h2>Meetings</h2>{p.demos.length === 0 ? <Empty>No meetings yet.</Empty> : <ul className="review">{p.demos.map((d: Row) => <li key={d.id}>
        <Meeting m={d} api={`${api}/demos/${d.id}`} calendar={`${api}/demos/${d.id}/calendar`} kinds={kinds} />{d.recording_link && <p><a href={d.recording_link} rel="noreferrer">Watch the recording</a></p>}
        {d.rating ? <p>Your rating: <Stars v={d.rating} /></p> : d.status === 'completed' && <Rate path={`${api}/demos/${d.id}/rating`} />}</li>)}</ul>}
        {p.deals[0] && <Book path={`${api}/deals/${p.deals[0].id}/bookings`} kinds={kinds} />}</section>
      <section><h2>Documents</h2><Table cols={['Document', 'Added']} empty="No documents yet." rows={p.files.map((f: Row) => [<a key="f" href={`/download${api}/files/${f.id}`}>{f.label}</a>, day(f.created_at)])} />
        {p.deals[0] && <Open label="Send us a document"><Form to={{ path: `${api}/deals/${p.deals[0].id}/files`, done: 'Received' }} submit="Send document"><Field label="File" hint="PDF, Office, text or picture, up to 10 MB" wide><input type="file" name="_:file" required /></Field><Field label="Type"><select name="purpose"><Choices from={PURPOSES.filter(([v]) => v !== 'proposal')} /></select></Field></Form></Open>}</section>
    </div><div>
      <section><h2>Quotes</h2><Table cols={['Quote', 'Status', { label: 'Before tax', num: true }]} empty="No quotes yet." rows={p.quotes.map((q: Row) => [<><Link href={`${here}/quotes/${q.id}`}>{q.ref}</Link><small>{q.product_name}, until {day(q.valid_until)}</small></>, <Status key="s" v={q.status} label={q.status === 'sent' || q.status === 'viewed' ? 'Waiting for you' : undefined} />, <Money key="m" v={q.base_minor} c={q.currency} />])} /></section>
      <section><h2>Invoices</h2><Table cols={['Invoice', 'Status', { label: 'Total', num: true }]} empty="No invoices yet." rows={p.invoices.map((i: Row) => [<><Link href={`${here}/invoices/${i.id}`}>{i.ref}</Link><small>Due {day(i.due_at)}</small></>, <Status key="s" v={i.status} />, <Money key="m" v={i.total_minor} c={i.currency} />])} /></section>
      <section><h2>Messages</h2><Inbox items={p.conversations.slice(0, 5)} base={`${here}/messages`} empty="No messages yet." note={(c) => `With ${c.partner_name ?? PLATFORM}`} />{p.deals.length > 0 && <Write api={api} here={here} deals={p.deals} />}</section>
      <section><h2>Help</h2>{p.tickets.length === 0 ? <Empty>You have not asked for help yet.</Empty> : <ul className="todo">{p.tickets.map((t: Row) => <li key={t.id}><Link href={`${here}/support/${t.id}`}>{t.subject}</Link><Status v={t.status} label={t.status === 'resolved' ? 'Solved' : 'Open'} /></li>)}</ul>}
        <Open label="Ask for help"><Form to={{ path: `${api}/tickets`, next: `${here}/support/:id` }} submit="Send request"><Field label="About"><select name="kind"><Choices from={KINDS} /></select></Field>{p.orders.length > 0 && <Field label="Order"><select name="orderId"><option value="">None</option>{p.orders.map((o: Row) => <option key={o.id} value={o.id}>{o.ref}, {o.product_name}</option>)}</select></Field>}<Field label="Subject" wide><input name="subject" required /></Field><Field label="What happened?" wide><textarea name="body" rows={4} required /></Field></Form></Open></section>
      <section><h2>How we may contact you</h2><Form to={{ method: 'PUT', path: `${api}/consents`, done: 'Saved' }} submit="Save choices" quiet>{Object.entries(CHANNEL).map(([k, l]) => { const now = p.consents.find((c: Row) => c.channel === k); return <Field key={k} label={l}><select name={`${k}:bool`} defaultValue={now ? String(now.allowed) : ''}>{!now && <option value="">Not decided</option>}<option value="true">Yes</option><option value="false">No</option></select></Field> })}</Form></section>
      {p.products.length > 0 && <section><h2>Recommend us</h2><p>Know a business that needs one of our products?</p><Open label="Introduce a business"><Enquire path={`${api}/referrals`} products={p.products} submit="Send introduction" done="Thank you. We will contact them (:ref)." /></Open></section>}
    </div></div>
    {p.orders.some((o: Row) => o.billing !== 'one_time') && <p><small>Prices repeat {[...new Set(p.orders.filter((o: Row) => o.billing !== 'one_time').map((o: Row) => billing(o.billing) === 'a month' ? 'every month' : 'every year'))].join(' and ')} until you cancel. Use “Change or cancel” at your order. {PLATFORM} handles your payments.</small></p>}
  </>}</>
}
