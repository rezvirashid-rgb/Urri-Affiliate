import Link from 'next/link'
import { translator } from '@/lib/i18n.ts'
import { Level } from '@/components/level.tsx'
import { RangeForm, rangeQuery } from '@/components/range.tsx'
import { type Figure, Kpi, Kpis } from '@/components/kpi.tsx'
import { amountOf, day, Head, Status, Timeline, Todo, Totals, many } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'
import { Field, Form } from '@/components/form.tsx'

export default async function Today({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, dates = rangeQuery(q)
  const [{ tasks, done, counts, earnings, events, announcements, incidents, month }, user, late, checklist] = await Promise.all([load(`/partner/home${dates && `?${dates}`}`), me().then((u) => u!), load('/partner/assignments'), load<Row[]>('/account/checklist')])
  const t = await translator(), sells = user.can.includes('leads'), goal = sells ? await load('/insights/target') : null
  const idle: Row[] = user.can.includes('insights') ? (await load('/insights')).next : []
  const monthName = (m: string) => new Date(m).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return <>
    <Head title="Today">{counts.products === 0 && user.can.includes('catalogue') ? <>Start by <Link href="/partner/products">choosing a product to sell</Link>.</> : `${many(counts.active_deals, 'active deal')}, ${counts.won_deals} won, ${many(counts.open_leads, 'lead', ' being checked')}`}</Head>
    {late.list.some((a: Row) => a.late) && <section className="notice"><h2>Training is late</h2><p>{late.list.filter((a: Row) => a.late).map((a: Row) => `${a.person}: ${a.title}`).join(', ')}. <Link href="/partner/training">Open Training</Link></p></section>}
    {incidents.map((i: Row) => <section key={i.id} className="notice"><h2>{i.resolved_at ? 'Referral tracking problem, now fixed' : 'Referral tracking problem'}</h2><p>{i.message}</p><p className="muted">Affected from {day(i.started_at)} {i.resolved_at ? `to ${day(i.resolved_at)}` : 'until now'}.</p></section>)}
    <Board month={month} money={user.can.includes('money')} referrals={user.can.includes('referrals')} />
    <Notices items={announcements} />
    {checklist.some((c: Row) => !c.done) && <Start steps={checklist} />}
    <div className="split">
      <div><section><h2>{t('To do')}</h2><Todo tasks={tasks} done={done} base="/account/tasks" hrefOf={(t) => (t.opportunity_id ? `/partner/deals/${t.opportunity_id}` : t.kind === 'add_payout_account' ? '/partner/account' : t.prospect_id ? `/partner/customers/${t.prospect_id}` : '/partner/leads')} /></section>
        {idle.length > 0 && <section><h2>Deals to move forward</h2><ul className="todo">{idle.slice(0, 5).map((n) => <li key={n.id}><Link href={`/partner/deals/${n.id}`}>{n.customer_name}</Link><small>No activity for {n.idle} days</small></li>)}</ul></section>}
        {user.can.includes('money') && <section><h2>{t('Your money')}</h2><RangeForm from={q.from} to={q.to} />{dates && <p><small>Earned in these dates. <Link href={`/partner/insights/reconciliation?${dates}`}>Money reconciliation for the same dates</Link></small></p>}<Totals rows={earnings} /></section>}</div>
      <div>{goal && <section><h2>{t('Your target this month')}</h2>
        {goal.current ? <p><label>{goal.months[0].done} of {goal.current} referrals<br /><progress max={goal.current} value={Math.min(goal.months[0].done, goal.current)} /></label></p> : <p>No target set for this month.</p>}
        <Form to={{ method: 'PUT', path: '/insights/target', done: 'Saved' }} submit="Save target" quiet><Field label="Referrals to register this month"><input name="count" type="number" min={1} defaultValue={goal.current ?? ''} required /></Field></Form>
        {goal.months.slice(goal.current ? 1 : 0).length > 0 && <ul className="notes">{goal.months.slice(goal.current ? 1 : 0).map((m: Row) => <li key={m.month}>{monthName(m.month)}: {m.done} of {m.target}</li>)}</ul>}</section>}
        <Level />
        <section><h2>{t('What happened')}</h2><Timeline events={events} /></section></div>
    </div>
  </>
}

/** This month so far, against the same days of last month. */
function Board({ month, money, referrals }: { month: Row; money: boolean; referrals: boolean }) {
  const than = 'by this day last month', q = month.quarter
  const earned: Figure[] = month.earned.map((e: Row) => ({ key: e.currency, value: amountOf(e.now, e.currency), now: BigInt(e.now), before: BigInt(e.before) }))
  const ready: Figure[] = month.ready.map((r: Row) => ({ key: r.currency, value: amountOf(r.payable, r.currency) }))
  const rate = (won: number, all: number) => (all ? `${Math.round((won / all) * 100)}%` : 'None yet')
  return <Kpis>
    {money && <><Kpi label="Commission earned this month" href="/partner/earnings" figures={earned} than={than} />
      <Kpi label="Ready to be paid to you" href="/partner/earnings" figures={ready} hint={month.ready.some((r: Row) => String(r.payable).startsWith('-')) ? 'Past its refund period, waiting for a payout. A minus amount is taken from your next payout.' : 'Past its refund period, waiting for a payout.'} /></>}
    <Kpi label="Referrals this month" href={referrals ? '/partner/leads' : undefined} figures={[{ value: String(month.referrals.now), now: month.referrals.now, before: month.referrals.before }]} than={than} />
    <Kpi label="Won from referrals" figures={[{ value: rate(q.won, q.referrals) }]} hint={<>{q.won} of {q.referrals} registered in 90 days. The 90 days before: {rate(q.won_before, q.referrals_before).toLowerCase()}.</>} />
  </Kpis>
}

/** The platform's notices in one place. One put away stays below, and can be brought back. */
function Notices({ items }: { items: Row[] }) {
  if (items.length === 0) return null
  const list = (dismissed: boolean) => <ul className="notices">{items.filter((a) => a.dismissed === dismissed).map((a) => <li key={a.id}><div><strong>{a.title}</strong><p className="pre">{a.body}</p></div>
    <Form to={{ path: `/partner/announcements/${a.id}/dismiss` }} submit={dismissed ? 'Bring back' : 'Dismiss'} quiet className="inline"><input type="hidden" name="on:bool" value={String(!dismissed)} /></Form></li>)}</ul>
  const away = items.filter((a) => a.dismissed).length
  return <section><h2>Notices</h2>{away < items.length && list(false)}{away > 0 && <details className="open"><summary>Dismissed notices ({away})</summary><div>{list(true)}</div></details>}</section>
}

/** The steps still to do. Those done are folded away. */
function Start({ steps }: { steps: Row[] }) {
  const done = steps.filter((c) => c.done)
  const list = (part: Row[]) => <ul className="todo">{part.map((c) => <li key={c.place}>{c.done ? <span>{c.label}</span> : <Link href={`/partner/${c.place}`}>{c.label}</Link>}<Status v={c.done ? 'completed' : 'waiting'} label={c.done ? 'Done' : 'To do'} /></li>)}</ul>
  return <section><h2>Getting started</h2><p><small>{done.length} of {steps.length} done</small></p><progress max={steps.length} value={done.length} aria-label="Getting started" />
    {list(steps.filter((c) => !c.done))}{done.length > 0 && <details className="open"><summary>Show what is done</summary><div>{list(done)}</div></details>}</section>
}
