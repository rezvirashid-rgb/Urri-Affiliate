import { redirect } from 'next/navigation'
import { Field, Form } from '@/components/form.tsx'
import { amountOf, day, Empty, Head, Money, Status, Table } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Shares({ searchParams }: { searchParams: Promise<{ sample?: string; currency?: string }> }) {
  const user = (await me())!
  if (user.accountType === 'individual' || user.role === 'viewer') redirect('/partner')
  const { sample = '', currency = 'USD' } = await searchParams
  const { rules, people, shares, balances, payments, exitRule, preview, today } = await load(`/partner/shares${sample ? `?sample=${encodeURIComponent(sample)}&currency=${encodeURIComponent(currency)}` : ''}`)
  const all = user.can.includes('money'), may = user.can.includes('team'), approves = user.can.includes('approve'), pays = user.can.includes('pay')
  const level = (r: Row, t: Row) => (r.basis === 'wins' ? `${t.from} wins` : `${amountOf(t.from, r.currency)} of commission`)
  const terms = (r: Row) => r.kind === 'percent' ? `${r.share_bps / 100}% of the commission`
    : r.kind === 'fixed' ? `${amountOf(r.amount_minor, r.currency)} for each commission, never more than the commission`
      : `${r.share_bps / 100}% of the commission, ${r.tiers.map((t: Row) => `${t.bps / 100}% from ${level(r, t)}`).join(', ')} earlier in the same month`
  const who = (r: Row) => (r.for_leader ? 'Team leaders, on their team’s referrals' : r.member ?? 'Everyone else in the team')
  const keep = exitRule?.keep_pending ?? true
  const leaving = keep ? 'Referrals made before someone leaves keep earning their share.' : 'Someone who has left earns no new shares, even on referrals they made.'
  const kindOfShare = (s: Row) => [s.as_leader && 'As team leader', s.adjustment && 'Adjustment after a refund'].filter(Boolean).join(' · ')
  const waiting = rules.filter((r: Row) => r.status === 'waiting'), approvers = people.filter((p: Row) => ['owner', 'admin'].includes(p.role))

  const balanceTable = (empty: string, mine: boolean) => <Table cols={[...(mine ? [] : ['Person']), { label: 'All shares', num: true }, { label: 'Ready to be paid', num: true }, { label: 'Paid', num: true }, { label: 'Still owed', num: true }]} empty={empty} keys={balances.map((b: Row) => `${b.user_id}${b.currency}`)}
    rows={balances.map((b: Row) => [...(mine ? [] : [<>{b.member}{!b.here && <small>Has left</small>}</>]), <Money key="t" v={b.total_minor} c={b.currency} />, <Money key="r" v={b.released_minor} c={b.currency} />, <Money key="p" v={b.paid_minor} c={b.currency} />, <Money key="o" v={b.owed_minor} c={b.currency} />])} />
  const paid = (mine: boolean) => <Table cols={['Date', ...(mine ? [] : ['Person']), 'Reference', { label: 'Amount', num: true }]} empty="No payments recorded yet." keys={payments.map((p: Row) => p.id)}
    rows={payments.map((p: Row) => [day(p.paid_on), ...(mine ? [] : [p.member]), p.reference, <Money key="a" v={p.amount_minor} c={p.currency} />])} />

  if (!all) return <><Head title="My share">What {user.orgName} passes on to you from the commissions on your referrals.</Head>
    <section><h2>Your terms</h2><Table cols={['Terms', 'For', 'Referrals made from']} empty="Your organization has not set any terms yet." keys={rules.map((r: Row) => r.id)} rows={rules.filter((r: Row) => !r.for_leader || user.role === 'leader').map((r: Row) => [terms(r), r.for_leader ? 'You, as team leader' : r.user_id ? 'You' : 'The team', day(r.starts_on)])} />
      <p><small>A rule of your own counts before the team rule. Terms apply to referrals made on or after their start date.</small></p></section>
    <section><h2>Your balance</h2>{balanceTable('Nothing yet.', true)}</section>
    <section><h2>Your shares</h2><Table cols={['Customer', 'Date', 'State of the commission', { label: 'Your share', num: true }]} empty="Nothing yet. A share appears when a commission is recorded on your referral." keys={shares.map((s: Row) => s.id)}
      rows={shares.map((s: Row) => [<>{s.company_name}{kindOfShare(s) && <small>{kindOfShare(s)}</small>}</>, day(s.created_at), <Status key="s" v={s.status} />, <Money key="m" v={s.amount_minor} c={s.currency} />])} /></section>
    <section><h2>Payments to you</h2>{paid(true)}</section>
    <section><h2>If you leave</h2><p>Shares already recorded stay yours. {leaving}</p>
      <details className="open"><summary>Leave {user.orgName}</summary><div><Form to={{ path: '/account/leave', next: '/login' }} submit="Leave the organization" danger confirm="You lose access at once. Your referrals stay with the organization."><Field label="Your password"><input name="password" type="password" autoComplete="current-password" required /></Field></Form></div></details></section></>

  return <><Head title="Member shares">What you pass on to your own people. It is separate from what the platform pays you, and does not change it.</Head>
    {waiting.length > 0 && <section><h2>Waiting for approval</h2>{waiting.map((r: Row) => <div key={r.id} className="notice"><p><strong>{who(r)}</strong>: {terms(r)}, for referrals from {day(r.starts_on)}. Proposed by {r.proposed_by}.</p>
      {approves && (r.created_by !== people.find((p: Row) => p.me)?.id ? <Form to={{ path: `/partner/share-rules/${r.id}/decision`, done: 'Approved' }} submit="Approve"><input type="hidden" name="approve" value="yes" /></Form>
        : approvers.length > 1 ? <p><small>Another owner or admin has to approve it.</small></p>
          : <Form to={{ path: `/partner/share-rules/${r.id}/decision`, done: 'Approved' }} submit="Approve my own change"><input type="hidden" name="approve" value="yes" /><Field label="Your password" hint="Asked because there is no second owner or admin"><input name="password" type="password" autoComplete="current-password" required /></Field></Form>)}
      {approves && <Form to={{ path: `/partner/share-rules/${r.id}/decision`, done: 'Declined' }} submit="Decline" quiet confirm="The proposed rule will not apply."><input type="hidden" name="approve" value="no" /></Form>}</div>)}</section>}
    <section><h2>Rules</h2><Table cols={['For', 'Terms', 'Referrals from', 'Status']} empty="No rules yet. Members get no share until one is approved." keys={rules.map((r: Row) => r.id)}
      rows={rules.map((r: Row) => [who(r), terms(r), day(r.starts_on), <><Status key="s" v={r.status === 'waiting' ? 'pending' : r.status} />{r.decided_by && <small>by {r.decided_by}</small>}</>])} />
      {may && <details className="open"><summary>Propose a rule</summary><div><Form to={{ path: '/partner/share-rules', done: 'Proposed' }} submit="Propose rule">
        <Field label="For"><select name="userId"><option value="">Everyone without a rule of their own</option>{people.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Kind of share"><select name="kind"><option value="percent">Percentage of the commission</option><option value="fixed">Fixed amount for each commission</option><option value="tiered">Percentage that rises in levels</option></select></Field>
        <Field label="Percentage" hint="For a percentage, or the starting one of levels"><input name="shareBps:percent" inputMode="decimal" /></Field>
        <Field label="Fixed amount" hint="Only for a fixed amount"><input name="amount" inputMode="decimal" /></Field>
        <Field label="Currency" hint="For a fixed amount or levels by commission"><input name="currency" maxLength={3} placeholder="USD" /></Field>
        <Field label="Levels count" hint="Only for levels, within one month"><select name="basis"><option value="">No levels</option><option value="wins">Deals won</option><option value="revenue">Commission brought in</option></select></Field>
        <Field label="First level starts at"><input name="tier1From" inputMode="decimal" /></Field><Field label="First level percentage"><input name="tier1Bps:percent" inputMode="decimal" /></Field>
        <Field label="Second level starts at"><input name="tier2From" inputMode="decimal" /></Field><Field label="Second level percentage"><input name="tier2Bps:percent" inputMode="decimal" /></Field>
        <Field label="For referrals made from"><input name="startsOn" type="date" min={today} defaultValue={today} required /></Field>
      </Form></div></details>}
      {may && <details className="open"><summary>Propose a team leader incentive</summary><div><Form to={{ path: '/partner/share-rules', done: 'Proposed' }} submit="Propose incentive"><input type="hidden" name="forLeader:bool" value="on" /><input type="hidden" name="kind" value="percent" />
        <Field label="Percentage of each commission" hint="Paid out of what the organization keeps, to the leader of the member’s team"><input name="shareBps:percent" inputMode="decimal" required /></Field>
        <Field label="For referrals made from"><input name="startsOn" type="date" min={today} defaultValue={today} required /></Field></Form></div></details>}</section>
    <section><h2>Try it on an amount</h2>
      <form className="filters" method="get"><Field label="Commission you receive"><input name="sample" inputMode="decimal" defaultValue={sample} required /></Field><Field label="Currency"><input name="currency" maxLength={3} defaultValue={currency} required /></Field><button>Show the split</button></form>
      {preview && (preview.rows.length === 0 ? <Empty>No rule gives anyone a share of this.</Empty> : <><p><small>If the person had brought the referral that earned {amountOf(preview.total_minor, preview.currency)}:</small></p>
        <Table cols={['Person', { label: 'Gets today', num: true }, { label: 'At the top level', num: true }, { label: 'Their leader gets', num: true }, { label: 'Organization keeps', num: true }, ...(waiting.length ? [{ label: 'Gets if approved', num: true as const }] : [])]} empty="" keys={preview.rows.map((p: Row) => p.id)}
          rows={preview.rows.map((p: Row) => [p.name, ...['now_minor', 'top_minor', 'leader_minor', 'keeps_minor'].map((k) => <Money key={k} v={p[k]} c={preview.currency} />), ...(waiting.length ? [<Money key="w" v={p.new_minor} c={preview.currency} />] : [])])} /></>)}</section>
    <section><h2>What you owe your people</h2>{balanceTable('No shares yet.', false)}
      {pays && balances.some((b: Row) => b.owed_minor !== '0' && !b.owed_minor.startsWith('-')) && <details className="open"><summary>Record a payment you made</summary><div>{balances.filter((b: Row) => b.owed_minor !== '0' && !b.owed_minor.startsWith('-')).map((b: Row) => <Form key={`${b.user_id}${b.currency}`} to={{ path: '/partner/member-payments', done: 'Recorded' }} submit={`Record payment to ${b.member} in ${b.currency}`}>
        <input type="hidden" name="userId" value={b.user_id} /><input type="hidden" name="currency" value={b.currency} />
        <Field label="Amount paid" hint={`Owed: ${amountOf(b.owed_minor, b.currency)}`}><input name="amount" inputMode="decimal" required /></Field>
        <Field label="Date paid"><input name="paidOn" type="date" max={today} defaultValue={today} required /></Field>
        <Field label="Bank or wallet reference"><input name="reference" required /></Field></Form>)}</div></details>}</section>
    <section><h2>Payments recorded</h2>{paid(false)}</section>
    <section><h2>When a member leaves</h2><p>Shares already recorded stay theirs. {leaving} A change here applies to referrals made from now on.</p>
      {may && <Form to={{ method: 'PUT', path: '/partner/exit-rule', done: 'Saved' }} submit="Save" quiet><Field label="Their referrals that have not yet earned"><select name="keepPending" key={String(keep)} defaultValue={keep ? 'yes' : 'no'}><option value="yes">Keep earning a share for them</option><option value="no">No longer earn a share for them</option></select></Field></Form>}</section></>
}
