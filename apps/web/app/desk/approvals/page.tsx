import Link from 'next/link'
import { countryName, day, Empty, Head, Status } from '@/components/ui.tsx'
import { Field, Form, Open } from '@/components/form.tsx'
import { active, Filters, matches, nothing } from '@/components/filters.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Approvals({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const params = await searchParams, choices = [{ name: 'status', label: 'State', options: [['pending', 'To review'], ['active', 'Active'], ['suspended', 'Suspended']] as Array<[string, string]> }], on = active(params, choices)
  const [{ organizations, partnerships, conversions, changes }, { transfers }] = await Promise.all([load('/desk/approvals'), load('/desk/transfers')])
  const user = (await me())!
  const reason = <Field label="Reason" wide><input name="reason" required /></Field>
  return <><Head title="Approvals" />
    {changes.length > 0 && <section><h2>Waiting for a second person</h2><ul className="review">{changes.map((c: Row) => <li key={c.id}>
      <div className="title"><h3>{c.summary}</h3><small>Asked by {c.requested_by}, {day(c.requested_at)}</small></div>
      <div className="inline">{c.by_id !== user.id && <Form to={{ path: `/desk/approvals/${c.id}`, done: 'Approved and done' }} submit="Approve" confirm="The change is made at once."><input type="hidden" name="approve" value="yes" /></Form>}
        <Form to={{ path: `/desk/approvals/${c.id}`, done: 'Declined' }} submit={c.by_id === user.id ? 'Withdraw' : 'Decline'} quiet><input type="hidden" name="approve" value="no" /></Form></div></li>)}</ul></section>}
    <section><h2>Partner applications</h2>{partnerships.filter((p: Row) => p.status === 'applied').length > 1 && <Open label="Decide several at once"><Form to={{ path: '/desk/partnerships/bulk/decision', done: ':done decided, :failed could not be. :why' }} submit="Save decisions">
      <fieldset className="field wide"><legend>Applications to decide</legend>{partnerships.filter((p: Row) => p.status === 'applied').map((p: Row) => <label className="check" key={p.id}><input type="checkbox" name="ids:many" value={p.id} />{p.partner_name}, {p.product_name}</label>)}</fieldset>
      <Field label="Decision"><select name="status"><option value="approved">Approve</option><option value="rejected">Decline</option></select></Field></Form></Open>}{partnerships.length === 0 ? <Empty>No applications yet.</Empty> : <ul className="review">{partnerships.map((p: Row) => <li key={p.id}>
      <div className="title"><h3><Link href={`/desk/organizations/${p.partner_org_id}`}>{p.partner_name}</Link> for {p.product_name}</h3><Status v={p.status} label={p.status === 'applied' ? 'To review' : undefined} /><small>{countryName(p.country)}{p.industries.length ? `, knows ${p.industries.join(', ')}` : ''}, {day(p.applied_at)}</small></div>
      {p.pitch && <p>{p.pitch}</p>}{p.flags.length > 0 && <p className="notice"><strong>Check:</strong> {p.flags.join(', ')}</p>}
      <div className="inline">{p.status !== 'approved' && <Form to={{ path: `/desk/partnerships/${p.id}/decision` }} submit="Approve partner"><input type="hidden" name="status" value="approved" /></Form>}
        {p.status === 'applied' && <Form to={{ path: `/desk/partnerships/${p.id}/decision` }} submit="Decline" quiet><input type="hidden" name="status" value="rejected" /></Form>}
        {p.status === 'approved' && <Form to={{ path: `/desk/partnerships/${p.id}/decision` }} submit="Suspend" quiet><input type="hidden" name="status" value="suspended" /></Form>}</div></li>)}</ul>}</section>
    {conversions.length > 0 && <section><h2>Requests to start an organization</h2><ul className="review">{conversions.map((c: Row) => <li key={c.id}>
      <div className="title"><h3>{c.name}</h3><small>Asked by <Link href={`/desk/organizations/${c.org_id}`}>{c.person}</Link>, {countryName(c.country)}, {day(c.requested_at)}</small></div>
      <div className="inline"><Form to={{ path: `/desk/conversions/${c.id}`, done: 'Organization created' }} submit="Create organization"><input type="hidden" name="approve" value="yes" /></Form>
        <Open label="Decline"><Form to={{ path: `/desk/conversions/${c.id}`, done: 'Declined' }} submit="Send decision" quiet><input type="hidden" name="approve" value="no" /><Field label="Reason" wide><input name="note" required /></Field></Form></Open></div></li>)}</ul></section>}
    {transfers.length > 0 && <section><h2>Members moving organization</h2><ul className="review">{transfers.map((t: Row) => <li key={t.id}>
      <div className="title"><h3>{t.user_name}</h3><small>From {t.from_name} to {t.to_name}, {t.email}</small></div><p>{t.reason}</p>
      <div className="inline"><Form to={{ path: `/desk/transfers/${t.id}`, done: 'Moved' }} submit={`Move ${t.user_name}`} confirm="Move this person now? Check the contracts first."><input type="hidden" name="approve:bool" value="true" /></Form>
        <Open label="Decline"><Form to={{ path: `/desk/transfers/${t.id}`, done: 'Declined' }} submit="Send decision" quiet><input type="hidden" name="approve:bool" value="false" /><Field label="Reason" wide><input name="note" required /></Field></Form></Open></div></li>)}</ul></section>}
    <section><h2>Partner accounts</h2><Filters path="/desk/approvals" on={on} choices={choices} search="Account name" />
      {Object.keys(on).length > 0 && !organizations.some((o: Row) => matches(on.q, o.name) && (!on.status || o.status === on.status)) && <Empty>{nothing(on, '/desk/approvals', '')}</Empty>}<ul className="review">{organizations.filter((o: Row) => matches(on.q, o.name) && (!on.status || o.status === on.status)).map((o: Row) => <li key={o.id}>
      <div className="title"><h3><Link href={`/desk/organizations/${o.id}`}>{o.name}</Link></h3><Status v={o.status} label={o.status === 'pending' ? 'To review' : undefined} /><small>{countryName(o.country)}, {o.contact}, {o.email}</small></div>
      {o.same_name && <p className="notice">Same legal name as {o.same_name}. Check that this is not a second account.</p>}{o.ownership === 'pending' && <p><Link href={`/desk/organizations/${o.id}`}>Ownership to approve</Link></p>}{o.about && <p>{o.about}</p>}{o.verification === 'submitted' && <p><Link href={`/desk/organizations/${o.id}`}>Identity documents to check</Link></p>}
      {o.status !== 'active' ? <div className="inline"><Form to={{ path: `/desk/organizations/${o.id}/approve` }} submit="Approve account" /></div> : <Open label="Suspend account"><Form to={{ path: `/desk/organizations/${o.id}/suspend` }} submit="Suspend account" danger>{reason}</Form></Open>}
    </li>)}</ul></section></>
}
