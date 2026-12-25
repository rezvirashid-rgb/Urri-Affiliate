import { redirect } from 'next/navigation'
import { Field, Form } from '@/components/form.tsx'
import { amountOf, day, Empty, Head, Money, Status, Table } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Shares({ searchParams }: { searchParams: Promise<{ sample?: string; currency?: string }> }) {
  const user = (await me())!
  if (user.accountType === 'individual' || user.role === 'viewer') redirect('/partner')
  const { sample = '', currency = 'USD' } = await searchParams
  const { rules, people, shares, totals, preview, today } = await load(`/partner/shares${sample ? `?sample=${encodeURIComponent(sample)}&currency=${encodeURIComponent(currency)}` : ''}`)
  const all = user.can.includes('money'), may = user.can.includes('team')
  const terms = (r: Row) => (r.kind === 'percent' ? `${r.share_bps / 100}% of the commission` : `${amountOf(r.amount_minor, r.currency)} for each commission, never more than the commission`)
  const who = (r: Row) => r.member ?? 'Everyone else in the team'
  const waiting = rules.filter((r: Row) => r.status === 'waiting'), approvers = people.filter((p: Row) => ['owner', 'admin'].includes(p.role))

  if (!all) return <><Head title="My share">What {user.orgName} passes on to you from the commissions on your referrals.</Head>
    <section><h2>Your terms</h2><Table cols={['Terms', 'For', 'Referrals made from']} empty="Your organization has not set any terms yet." keys={rules.map((r: Row) => r.id)} rows={rules.map((r: Row) => [terms(r), r.user_id ? 'You' : 'The team', day(r.starts_on)])} />
      <p><small>A rule of your own counts before the team rule. Terms apply to referrals made on or after their start date.</small></p></section>
    <section><h2>Your shares</h2><Table cols={['Customer', 'Date', 'State of the commission', { label: 'Your share', num: true }]} empty="Nothing yet. A share appears when a commission is recorded on your referral." keys={shares.map((s: Row) => s.id)}
      rows={shares.map((s: Row) => [s.company_name, day(s.created_at), <Status key="s" v={s.status} />, <Money key="m" v={s.amount_minor} c={s.currency} />])} /></section></>

  return <><Head title="Member shares">What you pass on to your own people. It is separate from what the platform pays you, and does not change it.</Head>
    {waiting.length > 0 && <section><h2>Waiting for approval</h2>{waiting.map((r: Row) => <div key={r.id} className="notice"><p><strong>{who(r)}</strong>: {terms(r)}, for referrals from {day(r.starts_on)}. Proposed by {r.proposed_by}.</p>
      {may && (r.created_by !== people.find((p: Row) => p.me)?.id ? <Form to={{ path: `/partner/share-rules/${r.id}/decision`, done: 'Approved' }} submit="Approve"><input type="hidden" name="approve" value="yes" /></Form>
        : approvers.length > 1 ? <p><small>Another owner or admin has to approve it.</small></p>
          : <Form to={{ path: `/partner/share-rules/${r.id}/decision`, done: 'Approved' }} submit="Approve my own change"><input type="hidden" name="approve" value="yes" /><Field label="Your password" hint="Asked because there is no second owner or admin"><input name="password" type="password" autoComplete="current-password" required /></Field></Form>)}
      {may && <Form to={{ path: `/partner/share-rules/${r.id}/decision`, done: 'Declined' }} submit="Decline" quiet confirm="The proposed rule will not apply."><input type="hidden" name="approve" value="no" /></Form>}</div>)}</section>}
    <section><h2>Rules</h2><Table cols={['For', 'Terms', 'Referrals from', 'Status']} empty="No rules yet. Members get no share until one is approved." keys={rules.map((r: Row) => r.id)}
      rows={rules.map((r: Row) => [who(r), terms(r), day(r.starts_on), <><Status key="s" v={r.status === 'waiting' ? 'pending' : r.status} />{r.decided_by && <small>by {r.decided_by}</small>}</>])} />
      {may && <details className="open"><summary>Propose a rule</summary><div><Form to={{ path: '/partner/share-rules', done: 'Proposed' }} submit="Propose rule">
        <Field label="For"><select name="userId"><option value="">Everyone without a rule of their own</option>{people.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Kind of share"><select name="kind"><option value="percent">Percentage of the commission</option><option value="fixed">Fixed amount for each commission</option></select></Field>
        <Field label="Percentage" hint="Fill this for a percentage"><input name="shareBps:percent" inputMode="decimal" /></Field>
        <Field label="Fixed amount" hint="Fill this for a fixed amount"><input name="amount" inputMode="decimal" /></Field>
        <Field label="Currency of the fixed amount"><input name="currency" maxLength={3} placeholder="USD" /></Field>
        <Field label="For referrals made from"><input name="startsOn" type="date" min={today} defaultValue={today} required /></Field>
      </Form></div></details>}</section>
    <section><h2>Try it on an amount</h2>
      <form className="filters" method="get"><Field label="Commission you receive"><input name="sample" inputMode="decimal" defaultValue={sample} required /></Field><Field label="Currency"><input name="currency" maxLength={3} defaultValue={currency} required /></Field><button>Show the split</button></form>
      {preview && (preview.rows.length === 0 ? <Empty>No rule gives anyone a share of this.</Empty> : <><p><small>If the person had brought the referral that earned {amountOf(preview.total_minor, preview.currency)}:</small></p>
        <Table cols={['Person', { label: 'Gets today', num: true }, { label: 'Organization keeps', num: true }, ...(waiting.length ? [{ label: 'Gets if approved', num: true as const }] : [])]} empty="" keys={preview.rows.map((p: Row) => p.id)}
          rows={preview.rows.map((p: Row) => [p.name, <Money key="n" v={p.now_minor} c={preview.currency} />, <Money key="k" v={String(BigInt(preview.total_minor) - BigInt(p.now_minor))} c={preview.currency} />, ...(waiting.length ? [<Money key="w" v={p.new_minor} c={preview.currency} />] : [])])} /></>)}</section>
    <section><h2>Shares so far</h2><Table cols={['Person', { label: 'All shares', num: true }, { label: 'From money you already have or can withdraw', num: true }]} empty="No shares yet." keys={totals.map((t: Row) => `${t.member}${t.currency}`)}
      rows={totals.map((t: Row) => [t.member, <Money key="a" v={t.amount_minor} c={t.currency} />, <Money key="r" v={t.released_minor} c={t.currency} />])} /></section></>
}
