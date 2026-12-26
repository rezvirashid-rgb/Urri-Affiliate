import Link from 'next/link'
import { translator } from '@/lib/i18n.ts'
import { Level } from '@/components/level.tsx'
import { RangeForm, rangeQuery } from '@/components/range.tsx'
import { day, Head, Status, Timeline, Todo, Totals, many } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'
import { Field, Form } from '@/components/form.tsx'

export default async function Today({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, dates = rangeQuery(q)
  const [{ tasks, counts, earnings, events, announcements, incidents }, user, late, checklist] = await Promise.all([load(`/partner/home${dates && `?${dates}`}`), me().then((u) => u!), load('/partner/assignments'), load<Row[]>('/account/checklist')])
  const t = await translator(), sells = user.can.includes('leads'), goal = sells ? await load('/insights/target') : null
  const monthName = (m: string) => new Date(m).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return <>
    <Head title="Today">{counts.products === 0 && user.can.includes('catalogue') ? <>Start by <Link href="/partner/products">choosing a product to sell</Link>.</> : `${many(counts.active_deals, 'active deal')}, ${counts.won_deals} won, ${many(counts.open_leads, 'lead', ' being checked')}`}</Head>
    {late.list.some((a: Row) => a.late) && <section className="notice"><h2>Training is late</h2><p>{late.list.filter((a: Row) => a.late).map((a: Row) => `${a.person}: ${a.title}`).join(', ')}. <Link href="/partner/training">Open Training</Link></p></section>}
    {incidents.map((i: Row) => <section key={i.id} className="notice"><h2>{i.resolved_at ? 'Referral tracking problem, now fixed' : 'Referral tracking problem'}</h2><p>{i.message}</p><p className="muted">Affected from {day(i.started_at)} {i.resolved_at ? `to ${day(i.resolved_at)}` : 'until now'}.</p></section>)}
    {announcements.map((a: Row) => <section key={a.id} className="notice"><h2>{a.title}</h2><p className="pre">{a.body}</p></section>)}
    {checklist.some((c: Row) => !c.done) && <section><h2>Getting started</h2><ul className="todo">{checklist.map((c: Row) => <li key={c.place}>{c.done ? <span>{c.label}</span> : <Link href={`/partner/${c.place}`}>{c.label}</Link>}<Status v={c.done ? 'completed' : 'waiting'} label={c.done ? 'Done' : 'To do'} /></li>)}</ul></section>}
    <div className="split">
      <div><section><h2>{t('To do')}</h2><Todo tasks={tasks} base="/account/tasks" hrefOf={(t) => (t.opportunity_id ? `/partner/deals/${t.opportunity_id}` : t.kind === 'add_payout_account' ? '/partner/account' : t.prospect_id ? `/partner/customers/${t.prospect_id}` : '/partner/leads')} /></section>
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
