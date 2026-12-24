import { formatMoney } from '@app/domain'
import Link from 'next/link'
import type { ReactNode } from 'react'
import type { Me, Row } from '@/lib/api.ts'
import { me, PLATFORM } from '@/lib/api.ts'
import { signOut } from '@/lib/actions.ts'
import { redirect } from 'next/navigation'
import { Field, Form } from './form.tsx'
import { NavLink } from './nav.tsx'

const NAV: Record<Me['kind'], Array<[string, string]>> = {
  partner: [['/partner', 'Today'], ['/partner/products', 'Products'], ['/partner/leads', 'Leads'], ['/partner/deals', 'Deals'], ['/partner/earnings', 'Earnings']],
  supplier: [['/supplier', 'Today'], ['/supplier/offers', 'Offers'], ['/supplier/leads', 'Leads'], ['/supplier/deals', 'Deals'], ['/supplier/money', 'Payments']],
  platform: [['/desk', 'Today'], ['/desk/approvals', 'Approvals'], ['/desk/products', 'Products'], ['/desk/leads', 'Leads'], ['/desk/deals', 'Deals'], ['/desk/messages', 'Held messages'], ['/desk/money', 'Money'], ['/desk/records', 'Records']],
}

export async function Shell({ kind, children }: { kind: Me['kind']; children: ReactNode }) {
  const user = await me()
  if (!user) redirect('/login')
  if (user.kind !== kind) redirect('/')
  return (
    <div className="book">
      <aside className="spine">
        <Link href="/" className="brand">{PLATFORM}</Link>
        <nav aria-label="Main">{NAV[kind].map(([href, label]) => <NavLink key={href} href={href}>{label}</NavLink>)}</nav>
        <div className="who"><strong>{user.orgName}</strong><span>{user.name}</span><form action={signOut}><button>Sign out</button></form></div>
      </aside>
      <main className="page">
        {user.orgStatus !== 'active' && <p className="notice">{user.orgStatus === 'pending' ? 'Your account is waiting for approval. You can look around, and start work once it is approved.' : 'Your account is suspended. Contact the platform team.'}</p>}
        {children}
      </main>
    </div>
  )
}

export const amountOf = (v: string | bigint | null | undefined, currency: string) => (v === null || v === undefined ? 'Not set' : formatMoney(BigInt(v), currency))
export function Money({ v, c }: { v: string | null | undefined; c: string }) { return <span className={v?.startsWith('-') ? 'money minus' : 'money'}>{amountOf(v, c)}</span> }
export const day = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '')
export const moment = (v: string) => new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
export const billing = (b: string) => ({ monthly: 'a month', annual: 'a year', one_time: 'one-time' })[b] ?? b

const GOOD = new Set(['active', 'approved', 'accepted', 'published', 'paid', 'won', 'delivered', 'completed', 'can_serve', 'payable'])
const BAD = new Set(['rejected', 'suspended', 'lost', 'reversed', 'clawed_back', 'refunded', 'blocked', 'failed', 'cancelled', 'cannot_serve', 'disputed', 'expired', 'void'])
const WORDS: Record<string, string> = { pending: 'Waiting', approved: 'Approved', payable: 'Ready to pay', processing: 'Being paid', on_hold: 'On hold', clawed_back: 'Taken back', part_refunded: 'Partly refunded', info_requested: 'Needs information', can_serve: 'Can serve', cannot_serve: 'Cannot serve', applied: 'Applied', open: 'Unpaid' }
export function Status({ v, label }: { v: string; label?: string }) {
  const word = label ?? WORDS[v] ?? v.charAt(0).toUpperCase() + v.slice(1).replace(/_/g, ' ')
  return <span className={`status ${GOOD.has(v) ? 'good' : BAD.has(v) ? 'bad' : 'wait'}`}>{word}</span>
}

export function Head({ title, children }: { title: string; children?: ReactNode }) { return <header className="head"><h1>{title}</h1>{children && <p>{children}</p>}</header> }
export function Empty({ children }: { children: ReactNode }) { return <p className="empty">{children}</p> }

/** Rows that hold a form need `keys`: without them, an open form could move to another record when the list changes. */
export function Table({ cols, rows, empty, keys }: { cols: Array<string | { label: string; num: true }>; rows: ReactNode[][]; empty: string; keys?: string[] }) {
  if (rows.length === 0) return <Empty>{empty}</Empty>
  const num = cols.map((c) => typeof c !== 'string')
  const names = cols.map((c) => (typeof c === 'string' ? c : c.label))
  return (
    <div className="scroll"><table>
      <thead><tr>{names.map((n, i) => <th key={i} className={num[i] ? 'num' : ''}>{n}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={keys?.[i] ?? i}>{r.map((cell, j) => <td key={j} data-label={names[j]} className={num[j] ? 'num' : ''}>{cell}</td>)}</tr>)}</tbody>
    </table></div>
  )
}

export function Track({ workflow, at }: { workflow: Row[]; at: string }) {
  const type = workflow.find((s) => s.key === at)?.type
  const steps = workflow.filter((s) => (type === 'lost' ? s.type !== 'won' : s.type !== 'lost'))
  const here = steps.findIndex((s) => s.key === at)
  return <ol className={`track ${type === 'lost' ? 'lost' : ''}`} aria-label="Deal stage">{steps.map((s, i) => <li key={s.key} className={i < here ? 'past' : i === here ? 'now' : ''} aria-current={i === here ? 'step' : undefined}>{s.label}</li>)}</ol>
}

export function StageForms({ base, deal, exclude = [] }: { base: string; deal: Row; exclude?: string[] }) {
  if (deal.stage_type === 'won' || deal.stage_type === 'lost') return null
  const here = deal.workflow.findIndex((s: Row) => s.key === deal.stage_key)
  const next = deal.workflow.filter((s: Row, i: number) => i !== here && s.type !== 'won' && !exclude.includes(s.type))
  return (
    <div className="moves">{next.map((s: Row) => (
      <details className="open" key={s.key}><summary>{s.type === 'lost' ? 'Mark as lost' : `Move to ${s.label.toLowerCase()}`}</summary><div>
        <Form to={{ path: `${base}/stage`, done: `Moved to ${s.label.toLowerCase()}` }} submit="Move" danger={s.type === 'lost'}>
          <input type="hidden" name="to" value={s.key} />
          {s.requires.map((q: Row) => <Field key={q.key} label={q.label}><input name={`evidence.${q.key}`} type={q.input} required /></Field>)}
        </Form></div></details>))}
    </div>
  )
}

export function Timeline({ events }: { events: Row[] }) {
  if (events.length === 0) return <Empty>Nothing has happened yet.</Empty>
  return <ol className="timeline">{events.map((e) => (
    <li key={e.id}><time dateTime={e.at}>{moment(e.at)}</time><div><span>{e.summary}</span><small>{e.actor}{e.customer_name ? `, ${e.customer_name}` : ''}</small></div></li>))}</ol>
}

export function Thread({ messages, base, hint }: { messages: Row[]; base: string; hint: string }) {
  return (
    <section><h2>Conversation</h2>
      {messages.length === 0 && <Empty>No messages yet.</Empty>}
      <ul className="thread">{messages.map((m) => (
        <li key={m.id} className={m.mine ? 'mine' : ''}><small>{m.sender}, {moment(m.created_at)}</small><p>{m.body}</p>
          {m.status !== 'delivered' && <Status v={m.status} label={m.status === 'held' ? 'Held for review' : 'Not delivered'} />}</li>))}</ul>
      <Form to={{ path: `${base}/messages`, done: 'Sent' }} submit="Send message"><Field label="Message" hint={hint} wide><textarea name="body" rows={3} required /></Field></Form>
    </section>
  )
}

export function Activities({ items, base }: { items: Row[]; base: string }) {
  return (
    <section><h2>Activity log</h2>
      {items.length === 0 ? <Empty>Log your calls and meetings here. Each entry extends your lead protection.</Empty> :
        <ul className="notes">{items.map((a) => <li key={a.id}><strong>{a.kind.charAt(0).toUpperCase() + a.kind.slice(1)}, {day(a.occurred_at)}</strong><p>{a.summary}</p>{a.next_step && <p className="next">Next: {a.next_step}</p>}<small>{a.author}{a.org ? `, ${a.org}` : ''}</small></li>)}</ul>}
      <details className="open"><summary>Log an activity</summary><div>
        <Form to={{ path: `${base}/activities`, done: 'Logged' }} submit="Save activity">
          <Field label="Type"><select name="kind">{['call', 'meeting', 'email', 'whatsapp', 'demo', 'visit', 'note'].map((k) => <option key={k} value={k}>{k === 'whatsapp' ? 'WhatsApp' : k.charAt(0).toUpperCase() + k.slice(1)}</option>)}</select></Field>
          <Field label="What happened" wide><textarea name="summary" rows={2} required /></Field>
          <Field label="Next step" wide><input name="nextStep" /></Field>
        </Form></div></details>
    </section>
  )
}

export function Totals({ rows, waiting = 'Waiting' }: { rows: Row[]; waiting?: string }) {
  if (rows.length === 0) return <Empty>No money yet. It appears here as soon as a customer pays.</Empty>
  return <div className="totals">{rows.map((t) => (
    <dl key={t.currency}>
      <div className="main"><dt>Paid to you</dt><dd><Money v={t.paid} c={t.currency} /></dd></div>
      <div><dt>Ready to pay</dt><dd><Money v={t.payable} c={t.currency} /></dd></div>
      <div><dt>{waiting}</dt><dd><Money v={t.waiting} c={t.currency} /></dd></div>
      {t.on_hold !== '0' && <div><dt>On hold</dt><dd><Money v={t.on_hold} c={t.currency} /></dd></div>}
    </dl>))}</div>
}

const WHEN: Record<string, string> = { first_sale: 'the first sale', recurring: 'each later payment', renewal: 'each renewal', upsell: 'more of the same product', cross_sell: 'other products' }
export function Terms({ components, currency }: { components: Row[]; currency: string }) {
  return <ul className="terms">{components.map((c) => (
    <li key={c.key}><strong>{c.kind === 'percent' ? `${c.rateBps / 100}%` : c.kind === 'fixed' ? amountOf(c.amountMinor, currency) : c.tiers.map((t: Row, i: number) => i === 0 ? `${t.rateBps / 100}%` : `${t.rateBps / 100}% above ${amountOf(t.fromMinor, currency)}`).join(', then ')}</strong>
      <span>on {c.triggers.map((t: string) => WHEN[t]).join(' and ')}{c.maxPeriods === 1 ? ', once' : c.maxPeriods ? `, for up to ${c.maxPeriods} payments` : c.kind !== 'fixed' && c.triggers.some((t: string) => t === 'recurring' || t === 'renewal') ? ', for as long as the customer pays' : ''}{c.capMinor ? `, up to ${amountOf(c.capMinor, currency)}` : ''}</span></li>))}</ul>
}

export function CommissionFields() {
  return <>
    <input type="hidden" name="commission.0.key" value="Commission" />
    <Field label="Commission type"><select name="commission.0.kind"><option value="percent">Percentage</option><option value="fixed">Fixed amount</option></select></Field>
    <Field label="Percentage" hint="For a percentage commission"><input name="commission.0.rateBps:percent" inputMode="decimal" placeholder="10" /></Field>
    <Field label="Fixed amount" hint="For a fixed commission"><input name="commission.0.amount" inputMode="decimal" /></Field>
    <Field label="Stop after payments" hint="Empty means for as long as the customer pays"><input name="commission.0.maxPeriods:int" inputMode="numeric" /></Field>
    <fieldset className="field wide"><legend>Pay it on</legend>{Object.entries({ first_sale: 'First sale', recurring: 'Later payments', renewal: 'Yearly renewals', upsell: 'Upsells', cross_sell: 'Cross-sells' }).map(([v, l]) => <label className="check" key={v}><input type="checkbox" name="commission.0.triggers:many" value={v} defaultChecked={v === 'first_sale' || v === 'recurring'} />{l}</label>)}</fieldset>
  </>
}

/** Only current countries: the region list also holds retired codes and groupings. */
const NOT_COUNTRIES = new Set(['AC', 'CP', 'CQ', 'DG', 'EA', 'EU', 'EZ', 'IC', 'QO', 'TA', 'UN', 'XA', 'XB', 'ZZ'])
const COUNTRIES = (() => {
  const names = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' })
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
  return letters.flatMap((a) => letters.map((b) => a + b)).filter((c) => !NOT_COUNTRIES.has(c) && Intl.getCanonicalLocales(`und-${c}`)[0] === `und-${c}`)
    .flatMap((code) => { const name = names.of(code); return name ? [{ code, name }] : [] }).sort((a, b) => a.name.localeCompare(b.name))
})()
export const countryName = (code: string) => COUNTRIES.find((c) => c.code === code)?.name ?? code
export function CountrySelect() { return <select name="country" required defaultValue=""><option value="" disabled>Choose a country</option>{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select> }

export function Todo({ tasks, hrefOf, done }: { tasks: Row[]; hrefOf: (t: Row) => string; done?: boolean }) {
  if (tasks.length === 0) return <Empty>Nothing is waiting for you.</Empty>
  return <ul className="todo">{tasks.map((t) => {
    const late = new Date(t.due_at) < new Date()
    return <li key={t.id}><Link href={hrefOf(t)}>{t.title}</Link><div className="inline"><small className={late ? 'late' : ''}>{late ? 'Was due' : 'Due'} {day(t.due_at)}</small>{done && ['bypass_check', 'customer_credit', 'overdue_task'].includes(t.kind) && <Form to={{ path: `/desk/tasks/${t.id}/done` }} submit="Mark done" quiet />}</div></li>
  })}</ul>
}

export function DealFacts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return <dl className="facts">{rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}

export function Orders({ orders, children }: { orders: Row[]; children?: (o: Row) => ReactNode }) {
  if (orders.length === 0) return <Empty>The order appears here when the platform confirms the win.</Empty>
  return <ul className="review">{orders.map((o) => <li key={o.id}>
    <div className="title"><h3>{o.ref}</h3><Status v={o.status} /><Status v={o.delivered_at ? 'delivered' : 'pending'} label={o.delivered_at ? `Delivered ${day(o.delivered_at)}` : 'Not delivered yet'} /></div>
    <p>{o.product_name ?? o.offer_title}, quantity {o.quantity}, {billing(o.billing) === 'one-time' ? 'one-time' : `billed every ${o.billing === 'monthly' ? 'month' : 'year'}`}</p>{children?.(o)}</li>)}</ul>
}
export function Payouts({ payouts }: { payouts: Row[] }) {
  return <Table cols={['Payout', 'Status', 'Paid on', 'Bank reference', { label: 'Amount', num: true }]} empty="No payouts yet." rows={payouts.map((p) => [p.ref, <Status key="s" v={p.status} />, day(p.paid_at), p.bank_reference ?? '', <Money key="m" v={p.amount_minor} c={p.currency} />])} />
}
