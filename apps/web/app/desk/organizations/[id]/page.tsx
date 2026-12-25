import { ResetTwoStep } from '@/components/reset.tsx'
import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { BankAccounts } from '@/components/supplier.tsx'
import { amountOf, countryName, day, DealFacts, Empty, Head, label, Stars, Status, Table } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Organization({ params }: { params: Promise<{ id: string }> }) {
  const [x, user] = await Promise.all([load(`/desk/organizations/${encodeURIComponent((await params).id)}`), me()]), { organization: o, members, documents, payoutAccounts, plans, stats, products, results, subPartners, tickets } = x
  const base = `/desk/organizations/${o.id}`, money = user!.can.includes('money') || user!.role === 'admin' || user!.role === 'finance'
  const reason = <Field label="Reason" wide><input name="reason" required /></Field>
  return <><Head title={o.name}>{`Sales partner, ${countryName(o.country)}, ${o.ref}`}</Head><p><Status v={o.status} label={o.status === 'pending' ? 'Waiting for approval' : undefined} /></p>
    <div className="moves">{o.status !== 'active' ? <Form to={{ path: `${base}/approve` }} submit="Approve account" /> : <Open label="Suspend account"><Form to={{ path: `${base}/suspend` }} submit="Suspend account" danger>{reason}</Form></Open>}
      <Open label="Write a message"><Form to={{ path: '/desk/messages', next: '/desk/messages/:id' }} submit="Send message"><input type="hidden" name="partnerOrgId" value={o.id} /><Field label="Subject" wide><input name="subject" maxLength={150} required /></Field><Field label="Message" wide><textarea name="body" rows={4} required /></Field></Form></Open></div>
    <div className="split"><div>
      <DealFacts rows={[['About', o.about], ['Website', o.website], ['Type', o.partner_type && label(o.partner_type)], ['Industries', o.industries.join(', ')], ['Customers', o.segments.join(', ')], ['Covers', o.coverage.map(countryName).join(', ')], ['Brought by', o.lead_partner && `${o.lead_partner}, earns ${o.override_bps / 100}%`], ['Joined', day(o.created_at)]]} />
      {stats && <section><h2>Results</h2><DealFacts rows={[['Leads', `${stats.accepted} accepted of ${stats.leads}`], ['Deals', `${stats.active} active, ${stats.won} won, ${stats.lost} lost`], ['Demos', stats.demos], ['Activities', stats.activities], ['Certificates', stats.certificates], ['Customer rating', stats.stars && <Stars v={stats.stars} />]]} /></section>}
      <section><h2>People</h2><Table cols={['Name', 'Role', 'Since', 'Sign-in']} empty="Nobody." keys={members.map((m: Row) => m.id)} rows={members.map((m: Row) => [<><strong>{m.name}</strong><small>{m.email}{m.phone && `, ${m.phone}`}{!m.email_verified && ', email not confirmed'}</small></>, label(m.role), day(m.joined_at), m.totp_on ? <ResetTwoStep key="r" id={m.id} /> : 'Password only'])} /></section>
      <section><h2>Products</h2><Table cols={['Product', 'Status']} empty="None yet." rows={products.map((p: Row) => [<Link key="l" href={`/desk/products/${p.id}`}>{p.name}</Link>, <Status key="s" v={p.status} />])} /></section>
      <section><h2>Training</h2><Table cols={['Person', 'Course', 'Result']} empty="No tests taken." rows={results.map((r: Row) => [r.person, r.title, <Status key="s" v={r.passed ? 'completed' : 'failed'} label={`${r.passed ? 'Passed' : 'Not passed'}, ${r.score_bps / 100}%`} />])} /></section>
      {subPartners.length > 0 && <section><h2>Partners they brought</h2><ul className="todo">{subPartners.map((s: Row) => <li key={s.id}><Link href={`/desk/organizations/${s.id}`}>{s.name}</Link>{s.override_bps !== undefined && <small>{s.override_bps / 100}%</small>}</li>)}</ul></section>}
      <section><h2>Requests</h2>{tickets.length === 0 ? <Empty>None.</Empty> : <ul className="todo">{tickets.map((t: Row) => <li key={t.id}><Link href={`/desk/support/${t.id}`}>{t.subject}</Link><Status v={t.status} label={t.status === 'resolved' ? 'Solved' : 'Open'} /></li>)}</ul>}</section>
    </div><div>
      <section><h2>Identity check</h2><p><Status v={o.verification === 'none' ? 'waiting' : o.verification} label={{ none: 'Not checked', submitted: 'Documents to check' }[o.verification as string]} /></p>{o.verification_note && <p>{o.verification_note}</p>}
        {documents.length > 0 && <ul className="bullets">{documents.map((d: Row) => <li key={d.id}><a href={`/download/desk/files/${d.id}`}>{d.label}</a>, {day(d.created_at)}</li>)}</ul>}
        {documents.length > 0 && <div className="moves">{o.verification !== 'verified' && <Form to={{ path: `${base}/verification`, done: 'Confirmed' }} submit="Confirm identity"><input type="hidden" name="status" value="verified" /></Form>}<Open label="Not accepted"><Form to={{ path: `${base}/verification`, done: 'Saved' }} submit="Reject documents" danger><input type="hidden" name="status" value="rejected" /><Field label="What is missing" wide><input name="note" required /></Field></Form></Open></div>}</section>
      <BankAccounts accounts={payoutAccounts} money={money} />
      <section><h2>Plan and tax</h2>{money ? <Form to={{ method: 'PUT', path: `${base}/terms`, done: 'Saved' }} submit="Save"><Field label="Plan"><select name="planId" defaultValue={o.plan_id ?? undefined}>{plans.map((p: Row) => <option key={p.id} value={p.id}>{p.name}, {p.monthly_minor === '0' ? 'free' : `${amountOf(p.monthly_minor, p.currency)} a month`}</option>)}</select></Field><Field label="Tax kept back from payouts, %"><input name="withholdingBps:percent" inputMode="decimal" defaultValue={o.withholding_bps / 100} required /></Field></Form> : <DealFacts rows={[['Plan', o.plan], ['Tax kept back', `${o.withholding_bps / 100}%`]]} />}</section></div></div></>
}
