import { formatMoney } from '@app/domain'
import Link from 'next/link'
import { Fragment, type ReactNode } from 'react'
import type { Me, Row } from '@/lib/api.ts'
import { homeOf, me, PLATFORM } from '@/lib/api.ts'
import { signOut, switchAccount } from '@/lib/actions.ts'
import { redirect } from 'next/navigation'
import { Bangla } from '@/components/bangla.tsx'
import { Language } from '@/components/language.tsx'
import { lang, translator } from '@/lib/i18n.ts'
import { Field, Form, Open } from './form.tsx'
import { DataTable } from './table.tsx'
import { Toaster } from './toast.tsx'
import { BottomNav, type Section, SideNav, Tabs, TopLink } from './nav.tsx'

type Page = [href: string, label: string, needs?: string]
type Entry = [label: string, icon: Section['icon'], pages: Page[], also?: string[]]
/** The first four entries are the ones a phone shows at the bottom. */
const NAV: Record<Me['kind'], Entry[]> = {
  partner: [
    ['Home', 'home', [['/partner', 'Home']]],
    ['Products', 'products', [['/partner/products', 'Products', 'catalogue'], ['/partner/campaigns', 'Campaigns', 'catalogue']]],
    ['Referrals', 'referrals', [['/partner/leads', 'Leads', 'referrals'], ['/partner/deals', 'Deals', 'referrals'], ['/partner/customers', 'Customers', 'leads']], ['/partner/accounts']],
    ['Earnings', 'earnings', [['/partner/earnings', 'Earnings', 'money'], ['/partner/shares', 'Member shares']], ['/partner/statements']],
    ['Promote', 'promote', [['/partner/links', 'Links and codes', 'referrals'], ['/partner/marketing', 'Posts and flyers', 'leads'], ['/partner/library', 'Library', 'catalogue'], ['/partner/training', 'Training', 'catalogue']]],
    ['Planner', 'planner', [['/partner/tasks', 'Tasks', 'support'], ['/partner/meetings', 'Meetings', 'deals']]],
    ['Messages', 'messages', [['/partner/messages', 'Messages', 'deals']]],
    ['Reports', 'reports', [['/partner/insights', 'Reports', 'insights']]],
    ['Team', 'team', [['/partner/team', 'People', 'people'], ['/partner/team/roles', 'Roles', 'team'], ['/partner/team/history', 'History', 'team'], ['/partner/team/incentives', 'Incentives']]],
  ],
  customer: [
    ['Home', 'home', [['/my', 'Home']]],
    ['Messages', 'messages', [['/my/messages', 'Messages']]],
    ['Ask', 'ask', [['/my/ask', 'Ask or get a quote']]],
    ['Products', 'products', [['/my/saved', 'Saved products']]],
    ['Company', 'company', [['/my/company', 'Company and team']]],
  ],
  platform: [
    ['Home', 'home', [['/desk', 'Home']]],
    ['Approvals', 'approvals', [['/desk/approvals', 'Approvals'], ['/desk/fraud', 'Fraud checks'], ['/desk/connections', 'Connections']], ['/desk/organizations']],
    ['Sales', 'sales', [['/desk/leads', 'Leads'], ['/desk/deals', 'Deals'], ['/desk/enquiries', 'Enquiries'], ['/desk/quotes', 'Quotes'], ['/desk/demos', 'Meetings']]],
    ['Inbox', 'inbox', [['/desk/messages', 'Messages'], ['/desk/support', 'Support'], ['/desk/help', 'Help answers'], ['/desk/community', 'Community']]],
    ['Catalogue', 'catalogue', [['/desk/products', 'Products'], ['/desk/campaigns', 'Campaigns'], ['/desk/suppliers', 'Suppliers'], ['/desk/content', 'Sales material'], ['/desk/marketing', 'Marketing'], ['/desk/training', 'Training'], ['/desk/levels', 'Levels and feedback']]],
    ['Customers', 'customers', [['/desk/customers', 'Customers']]],
    ['Finance', 'finance', [['/desk/money', 'Money'], ['/desk/sales', 'Sales and profit']]],
    ['Reports', 'reports', [['/desk/insights', 'Reports']]],
    ['Settings', 'settings', [['/desk/admin', 'Administration'], ['/desk/records', 'Records'], ['/desk/announcements', 'Announcements']]],
  ],
}

/** Whether this person's menu offers a page. */
function mayOpen(user: Me, href: string, needs?: string): boolean {
  if (href.startsWith('/partner/team') && user.accountType === 'individual') return false
  if (href === '/desk/connections' && user.role !== 'admin') return false
  if (href === '/partner/shares' && (user.accountType === 'individual' || user.role === 'viewer')) return false
  return !needs || (user.can as string[]).includes(needs) || (needs === 'people' && ((user.can as string[]).includes('team') || user.role === 'leader'))
}
/** For links inside text, such as the guide, so that nobody is sent to a page they cannot open. */
export function canOpen(user: Me, href: string): boolean {
  if (href === '/partner/account') return user.can.includes('account') || user.can.includes('money')
  const page = NAV[user.kind].flatMap(([, , pages]) => pages).find(([h]) => h === href)
  return mayOpen(user, href, page?.[2])
}

export async function Shell({ kind, children }: { kind: Me['kind']; children: ReactNode }) {
  const user = await me()
  if (!user) redirect('/login')
  if (user.kind !== kind) redirect('/')
  const home = homeOf(kind)
  const t = await translator()
  const sections = NAV[kind].flatMap(([label, icon, pages, also]): Section[] => {
    const tabs = pages.filter(([href, , needs]) => mayOpen(user, href, needs)).map(([href, label]) => ({ href, label: t(href === '/partner/shares' && !user.can.includes('money') ? 'My share' : label) }))
    return tabs.length ? [{ label: t(label), icon, tabs, also }] : []
  })
  const account = <>
    {kind === 'platform' && <form action="/desk/search" role="search"><input type="search" name="q" aria-label="Search everything" placeholder="Search" minLength={2} required /></form>}
    {kind === 'partner' && <><form action="/partner/search" role="search"><input type="search" name="q" aria-label={t('Search your records')} placeholder={t('Search')} minLength={2} maxLength={100} required /></form><TopLink href="/partner/help" label={t('Help')} icon="help" />{(user.can.includes('account') || user.can.includes('money')) && <TopLink href="/partner/account" label={t('Account')} icon="settings" />}</>}
    {kind === 'customer' && <><TopLink href="/my/help" label={t('Help')} icon="help" /><Language /></>}
    {kind === 'platform' && <TopLink href="/desk/guide" label="Help" icon="help" />}
    <TopLink href={`${home}/profile`} label={user.name} icon="account" />
    <form action={signOut}><button className="plain">{t('Sign out')}</button></form>
  </>
  return (
    <div className="book">
      {kind !== 'platform' && (await lang()) === 'bn' && <Bangla />}
      <aside className="spine">
        <Link href="/" className="brand">{PLATFORM}</Link>
        <SideNav sections={sections} />
      </aside>
      <div className="main">
        <header className="top">
          <Link href={home} className="brand">{PLATFORM}</Link>
          {user.accounts.length > 1
            ? <form action={switchAccount} className="switcher" aria-label="Account in use">{user.accounts.map((a) => <button key={a.orgId} name="orgId" value={a.orgId} aria-pressed={a.orgId === user.orgId}>{a.accountType === 'individual' ? 'Personal' : a.name}</button>)}</form>
            : <p className="org"><strong>{user.orgName}</strong></p>}
          <div className="wide-only">{account}</div>
          {kind !== 'customer' && <TopLink href={`${home}/news`} label={t('Notifications')} icon="bell" count={user.unread} />}
        </header>
        <main className="page">
          <Tabs sections={sections} />
          {user.orgStatus !== 'active' && <p className="notice">{user.orgStatus === 'pending' ? 'Your account is waiting for approval. You can look around, and start work once it is approved.' : <>Your account is suspended{user.statusReason ? `: ${user.statusReason}` : ''}. {user.reactivationAskedAt ? 'We are looking at your request.' : <>Fix what is asked, then <Link href={user.kind === 'partner' ? '/partner/account' : '/my/account'}>ask us to look again</Link>.</>}</>}</p>}
          {!user.emailVerified && kind !== 'platform' && <div className="notice">Confirm your email address with the link we sent to {user.email}.<Form to={{ path: '/auth/verify', done: 'Sent. Look in your inbox.' }} submit="Send it again" quiet /></div>}
          {children}
        </main>
      </div>
      <BottomNav sections={sections} more={t('More')}>{account}</BottomNav>
      <Toaster />
    </div>
  )
}

export const amountOf = (v: string | bigint | null | undefined, currency: string) => (v === null || v === undefined ? 'Not set' : formatMoney(BigInt(v), currency))
export function Money({ v, c }: { v: string | null | undefined; c: string }) { return <span className={v?.startsWith('-') ? 'money minus' : 'money'}>{amountOf(v, c)}</span> }
export const day = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '')
export const moment = (v: string) => new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
export const billing = (b: string) => ({ monthly: 'a month', annual: 'a year', one_time: 'one-time' })[b] ?? b

const GOOD = new Set(['connected', 'verified', 'confirmed', 'scheduled', 'sent', 'viewed', 'resolved', 'interested', 'active', 'approved', 'accepted', 'published', 'paid', 'won', 'delivered', 'completed', 'payable'])
const BAD = new Set(['failing', 'rejected', 'suspended', 'lost', 'reversed', 'clawed_back', 'refunded', 'charged_back', 'declined', 'no_show', 'blocked', 'failed', 'cancelled', 'disputed', 'expired', 'void'])
const WORDS: Record<string, string> = { pending: 'Waiting', approved: 'Approved', payable: 'Ready to pay', processing: 'Being paid', on_hold: 'On hold', clawed_back: 'Taken back', part_refunded: 'Partly refunded', info_requested: 'Needs information', applied: 'Applied', open: 'Unpaid', waiting_approval: 'Being checked', replaced: 'Replaced', no_show: 'Did not take place', none: 'Not checked', submitted: 'Submitted', not_now: 'Not now' }
export function Status({ v, label }: { v: string; label?: string }) {
  const word = label ?? WORDS[v] ?? v.charAt(0).toUpperCase() + v.slice(1).replace(/_/g, ' ')
  return <span className={`status ${GOOD.has(v) ? 'good' : BAD.has(v) ? 'bad' : 'wait'}`}>{word}</span>
}

/** The top of a page. `crumbs` lead back from a detail page; `action` is its main action. */
export async function Head({ title, children, crumbs, action }: { title: string; children?: ReactNode; crumbs?: Array<[label: string, href: string]>; action?: ReactNode }) {
  const t = await translator()
  return <header className="head">
    {crumbs && <nav className="crumbs" aria-label="Breadcrumb"><ol>{crumbs.map(([label, href]) => <li key={href}><Link href={href}>{t(label)}</Link></li>)}<li aria-current="page">{t(title)}</li></ol></nav>}
    <div className="head-line"><h1>{t(title)}</h1>{action}</div>{children && <p>{children}</p>}</header>
}
/** 1 deal, 2 deals. */
export const many = (n: number, one: string, more = '') => `${n} ${one}${n === 1 ? '' : 's'}${more}`
export function Empty({ children }: { children: ReactNode }) { return <p className="empty">{children}</p> }

/** Rows that hold a form need `keys`: without them, an open form could move to another record when the list changes. */
/** Moves between the pages a long list arrives in. Shows nothing while everything fits on one. */
export function Older({ path, page, count, size = 200, name = 'page', keep = {} }: { path: string; page: number; count: number; size?: number; name?: string; keep?: Record<string, string> }) {
  if (page === 1 && count < size) return null
  const to = (n: number) => `${path}?${new URLSearchParams({ ...keep, [name]: String(n) })}`
  return <nav className="paging" aria-label="Older and newer records">{page > 1 && <Link className="button quiet" href={to(page - 1)}>Newer</Link>}<span>Page {page}</span>{count >= size && <Link className="button quiet" href={to(page + 1)}>Older</Link>}</nav>
}

export function Table({ cols, rows, empty, keys }: { cols: Array<string | { label: string; num: true }>; rows: ReactNode[][]; empty: string; keys?: string[] }) {
  if (rows.length === 0) return <Empty>{empty}</Empty>
  const num = cols.map((c) => typeof c !== 'string')
  // The rows cross to the browser as lists, where React wants a key on each item. A cell's place in its row is its key.
  const cells = rows.map((r) => r.map((c, i) => <Fragment key={i}>{c}</Fragment>))
  return <DataTable cols={cols.map((c) => (typeof c === 'string' ? c : c.label))} num={num} rows={cells} keys={keys} />
}

export function Track({ workflow, at }: { workflow: Row[]; at: string }) {
  const type = workflow.find((s) => s.key === at)?.type
  const steps = workflow.filter((s) => (type === 'lost' ? s.type !== 'won' : s.type !== 'lost'))
  const here = steps.findIndex((s) => s.key === at)
  return <ol className={`track ${type === 'lost' ? 'lost' : ''}`} aria-label="Deal stage">{steps.map((s, i) => <li key={s.key} className={i < here ? 'past' : i === here ? 'now' : ''} aria-current={i === here ? 'step' : undefined}>{s.label}</li>)}</ol>
}

export function StageForms({ base, deal, exception }: { base: string; deal: Row; exception?: boolean }) {
  if (deal.stage_type === 'won' || deal.stage_type === 'lost') return null
  const here = deal.workflow.findIndex((s: Row) => s.key === deal.stage_key)
  const next = deal.workflow.filter((s: Row, i: number) => i !== here && s.type !== 'won')
  return (
    <div className="moves">{next.map((s: Row) => (
      <details className="open" key={s.key}><summary>{s.type === 'lost' ? 'Mark as lost' : `Move to ${s.label.toLowerCase()}`}</summary><div>
        <Form to={{ path: `${base}/stage`, done: `Moved to ${s.label.toLowerCase()}` }} submit="Move" danger={s.type === 'lost'}>
          <input type="hidden" name="to" value={s.key} />
          {s.requires.map((q: Row) => <Field key={q.key} label={q.label}><input name={`evidence.${q.key}`} type={q.input} required={!exception} /></Field>)}
          {exception && s.requires.length > 0 && <Field label="Reason, if you skip a field or a step" wide><input name="exceptionReason" /></Field>}
        </Form></div></details>))}
    </div>
  )
}

export function Timeline({ events }: { events: Row[] }) {
  if (events.length === 0) return <Empty>Nothing has happened yet.</Empty>
  return <ol className="timeline">{events.map((e) => (
    <li key={e.id}><time dateTime={e.at}>{moment(e.at)}</time><div><span>{e.summary}</span><small>{e.actor}{e.customer_name ? `, ${e.customer_name}` : ''}</small></div></li>))}</ol>
}

/** Messages with a box to answer. `to` is sent along when the same place holds two conversations. */
export function Thread({ messages, path, title = 'Conversation', field = 'Message', hint, to, empty = 'No messages yet.', children }: { messages: Row[]; path?: string; title?: string; field?: string; hint?: string; to?: 'customer' | 'team'; empty?: string; children?: ReactNode }) {
  return (
    <section><h2>{title}</h2>{children}
      {messages.length === 0 && <Empty>{empty}</Empty>}
      <ul className="thread">{messages.map((m) => (
        <li key={m.id} className={m.mine ? 'mine' : ''}><small>{m.sender}, {moment(m.created_at)}{m.via === 'email' && ', by email'}</small><p className="pre">{m.body}</p>
          {m.status && m.status !== 'delivered' && <Status v={m.status} label={m.status === 'held' ? 'Held for review' : 'Not delivered'} />}</li>))}</ul>
      {path && <Form to={{ path, done: 'Sent' }} submit="Send message">{to && <input type="hidden" name="to" value={to} />}<Field label={field} hint={hint} wide><textarea name="body" rows={3} required /></Field></Form>}
    </section>
  )
}

/** One line per conversation, the newest first. New ones stand out. */
export function Inbox({ items, base, note, empty }: { items: Row[]; base: string; note?: (c: Row) => ReactNode; empty: string }) {
  if (items.length === 0) return <Empty>{empty}</Empty>
  return <ul className="inbox">{items.map((c) => <li key={c.id} className={c.unread ? 'new' : ''}><Link href={`${base}/${c.id}`}>{c.subject}</Link><time dateTime={c.last_at}>{moment(c.last_at)}</time><p>{c.body && <>{c.mine ? 'You' : c.sender}: {c.body}</>}</p>{(note || c.unread) && <small>{c.unread && <Status v="new" label="New" />} {note?.(c)}</small>}</li>)}</ul>
}

export function Activities({ items, base, empty = 'Log your calls and meetings here. Each entry extends your lead protection.' }: { items: Row[]; base: string; empty?: string }) {
  return (
    <section><h2>Activity log</h2>
      {items.length === 0 ? <Empty>{empty}</Empty> :
        <ul className="notes">{items.map((a) => <li key={a.id}><strong>{a.kind.charAt(0).toUpperCase() + a.kind.slice(1)}, {day(a.occurred_at)}</strong><p>{a.summary}</p>{a.next_step && <p className="next">Next: {a.next_step}</p>}<small>{a.author}{a.org ? `, ${a.org}` : ''}</small></li>)}</ul>}
      <details className="open"><summary>Log an activity</summary><div>
        <Form to={{ path: `${base}/activities`, done: 'Logged' }} submit="Save activity">
          <Field label="Type"><select name="kind">{['call', 'meeting', 'email', 'whatsapp', 'demo', 'visit', 'proposal', 'feedback', 'negotiation', 'objection', 'note'].map((k) => <option key={k} value={k}>{k === 'whatsapp' ? 'WhatsApp' : k.charAt(0).toUpperCase() + k.slice(1)}</option>)}</select></Field>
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
    <li key={c.key}><strong>{c.kind === 'percent' ? `${c.rateBps / 100}%` : c.kind === 'fixed' || c.kind === 'milestone' ? amountOf(c.amountMinor, currency) : c.tiers.map((t: Row, i: number) => i === 0 ? `${t.rateBps / 100}%` : `${t.rateBps / 100}% above ${amountOf(t.fromMinor, currency)}`).join(', then ')}</strong>
      <span>{c.kind === 'milestone' ? (c.stage === 'demo' ? 'for each completed demo' : 'for each qualified customer') : <>on {c.triggers.map((t: string) => WHEN[t]).join(' and ')}{c.maxPeriods === 1 ? ', once' : c.maxPeriods ? `, for up to ${c.maxPeriods} payments` : c.kind !== 'fixed' && c.triggers.some((t: string) => t === 'recurring' || t === 'renewal') ? ', for as long as the customer pays' : ''}{c.capMinor ? `, up to ${amountOf(c.capMinor, currency)}` : ''}</>}</span></li>))}</ul>
}

export function CommissionFields() {
  return <>
    <input type="hidden" name="commission.0.key" value="Commission" />
    <Field label="Commission type"><select name="commission.0.kind"><option value="percent">Percentage</option><option value="tiered">Percentage that grows</option><option value="fixed">Fixed amount</option></select></Field>
    <Field label="Percentage" hint="For a growing percentage, the rate at the start"><input name="commission.0.rateBps:percent" inputMode="decimal" placeholder="10" /></Field>
    <Field label="Fixed amount" hint="For a fixed commission"><input name="commission.0.amount" inputMode="decimal" /></Field>
    {[0, 1].map((n) => <Fragment key={n}><Field label={n ? 'Then once they paid' : 'Grows once the customer paid'} hint="Total before tax. For a growing percentage only."><input name={`commission.0.tiers.${n}.from`} inputMode="decimal" /></Field>
      <Field label="New percentage"><input name={`commission.0.tiers.${n}.rateBps:percent`} inputMode="decimal" /></Field></Fragment>)}
    <Field label="Stop after payments" hint="Empty means for as long as the customer pays"><input name="commission.0.maxPeriods:int" inputMode="numeric" /></Field>
    <fieldset className="field wide"><legend>Pay it on</legend>{Object.entries({ first_sale: 'First sale', recurring: 'Later payments', renewal: 'Yearly renewals', upsell: 'Upsells', cross_sell: 'Cross-sells' }).map(([v, l]) => <label className="check" key={v}><input type="checkbox" name="commission.0.triggers:many" value={v} defaultChecked={v === 'first_sale' || v === 'recurring'} />{l}</label>)}</fieldset>
    <input type="hidden" name="commission.1.key:if" value="Step payment" /><input type="hidden" name="commission.1.kind:if" value="milestone" />
    <Field label="Extra payment for a step" hint="Optional. Paid once, after you confirm it."><input name="commission.1.amount" inputMode="decimal" /></Field>
    <Field label="Which step"><select name="commission.1.stage:if"><option value="demo">Completed demo</option><option value="qualified">Qualified customer</option></select></Field>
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
export function CountrySelect({ name = 'country', value = '', any }: { name?: string; value?: string; any?: string }) { return <select name={name} required={!any} defaultValue={value}><option value="" disabled={!any}>{any ?? 'Choose a country'}</option>{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select> }
export function Countries({ name, value }: { name: string; value: string[] }) { return <select multiple name={`${name}:many`} defaultValue={value}>{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select> }
export function Stars({ v, n }: { v: number | null | undefined; n?: number }) { return v ? <span className="stars"><b aria-hidden="true">{'★'.repeat(Math.round(v))}</b> {v}{n ? ` (${n})` : ''}</span> : null }
export const label = (v: string) => v.charAt(0).toUpperCase() + v.slice(1).replace(/_/g, ' ')
export const Choices = ({ from }: { from: Array<[string, string]> | string[] }) => <>{from.map((o) => { const [v, l] = typeof o === 'string' ? [o, label(o)] : o; return <option key={v} value={v}>{l}</option> })}</>

export function Todo({ tasks, hrefOf, base, done = [] }: { tasks: Row[]; hrefOf: (t: Row) => string; base?: string; done?: Row[] }) {
  // What was marked done by mistake can be put back the same day.
  const undo = base && done.length > 0 && <details className="open"><summary>Done today ({done.length})</summary><ul className="todo">{done.map((t) => <li key={t.id}><div>{t.title}</div><div className="inline"><Form to={{ path: `${base}/${t.id}/reopen`, done: 'Put back' }} submit="Put back" quiet /></div></li>)}</ul></details>
  if (tasks.length === 0) return <><Empty>Nothing is waiting for you.</Empty>{undo}</>
  const list = (part: Row[]) => <ul className="todo">{part.map((t) => {
    const late = new Date(t.due_at) < new Date()
    return <li key={t.id}><div><Link href={hrefOf(t)}>{t.title}</Link>{t.notes && <small className="pre">{t.notes}</small>}</div><div className="inline"><small className={late ? 'late' : ''}>{t.priority === 'high' ? 'Urgent. ' : ''}{late ? 'Was due' : 'Due'} {day(t.due_at)}{t.assignee ? `, ${t.assignee}` : ''}</small>
      {base && (t.manual || ['manual', 'follow_up', 'bypass_check', 'customer_credit', 'overdue_task', 'invite_partner', 'check_in'].includes(t.kind)) && <Form to={{ path: `${base}/${t.id}/done`, done: 'Done' }} submit="Mark done" quiet />}</div></li>
  })}</ul>
  // A busy day can hold hundreds: the most urgent are shown, the rest open on request.
  return <><Fold items={tasks} draw={list} />{undo}</>
}
export function Fold<T>({ items, draw, first = 12 }: { items: T[]; draw: (part: T[]) => ReactNode; first?: number }) {
  return <>{draw(items.slice(0, first))}{items.length > first && <details className="rest"><summary>Show {items.length - first} more</summary>{draw(items.slice(first))}</details>}</>
}
export function AddTask({ path, team, children }: { path: string; team: Row[]; children?: ReactNode }) {
  return <Open label="Add a task"><Form to={{ path, done: 'Task added' }} submit="Add task">{children}
    <Field label="What to do" wide><input name="title" required /></Field>
    <Field label="Due (UTC)"><input name="dueAt:utc" type="datetime-local" required /></Field>
    <Field label="Priority"><select name="priority" defaultValue="normal"><Choices from={['low', 'normal', 'high']} /></select></Field>
    {team.length > 1 && <Field label="For"><select name="assigneeId"><option value="">Me</option>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>}
    <Field label="Notes" wide><textarea name="notes" rows={2} /></Field></Form></Open>
}

/** Where one record stands, at a glance, above its detail. Anything not known is left out. */
export async function Summary({ items }: { items: Array<[label: string, value: ReactNode]> }) {
  const t = await translator()
  return <dl className="summary">{items.filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false).map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{v}</dd></div>)}</dl>
}

export function DealFacts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return <dl className="facts">{rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}

/** What must happen after an order is paid. Each side ticks off its own steps. */
export function Steps({ steps, base, others = 'by the other side' }: { steps: Row[]; base: string; others?: string }) {
  if (steps.length === 0) return null
  return <ul className="steps">{steps.map((s) => <li key={s.id} className={s.done_at ? 'done' : ''}><span>{s.title}{!s.yours && !s.done_at && <small> {others}</small>}{!s.done_at && s.due_on && <small className={new Date(s.due_on) < new Date(new Date().toDateString()) ? 'late' : undefined}> Due {day(s.due_on)}{new Date(s.due_on) < new Date(new Date().toDateString()) && ', late'}</small>}</span>{s.done_at ? <small>Done {day(s.done_at)}</small> : s.yours && <Form to={{ path: `${base}/${s.id}/done`, done: 'Done' }} submit="Mark done" quiet className="inline" />}</li>)}</ul>
}

export function Orders({ orders, children }: { orders: Row[]; children?: (o: Row) => ReactNode }) {
  if (orders.length === 0) return <Empty>The order appears here when the platform confirms the win.</Empty>
  return <ul className="review">{orders.map((o) => <li key={o.id}>
    <div className="title"><h3>{o.ref}</h3><Status v={o.status} /><Status v={o.delivered_at ? 'delivered' : 'pending'} label={o.delivered_at ? `Delivered ${day(o.delivered_at)}` : 'Not delivered yet'} /></div>
    <p>{o.product_name ?? o.offer_title}, quantity {o.quantity}, {billing(o.billing) === 'one-time' ? 'one-time' : `billed every ${o.billing === 'monthly' ? 'month' : 'year'}`}</p>{children?.(o)}</li>)}</ul>
}
export function Payouts({ payouts }: { payouts: Row[] }) {
  return <Table cols={['Payout', 'Status', 'Paid on', 'Bank reference', { label: 'Sent to you', num: true }]} empty="No payouts yet." rows={payouts.map((p) => [<>{p.ref}{p.tax_minor && p.tax_minor !== '0' && <small>Tax kept back: <Money v={p.tax_minor} c={p.currency} /></small>}</>, <Status key="s" v={p.status} />, day(p.paid_at), p.bank_reference ?? '', <Money key="m" v={(BigInt(p.amount_minor) - BigInt(p.tax_minor ?? 0)).toString()} c={p.currency} />])} />
}
