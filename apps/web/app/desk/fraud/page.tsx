import { Field, Form, Open } from '@/components/form.tsx'
import { day, Head, Table, Money } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const WHY: Record<string, string> = { unknown: 'No such code', ended: 'Ended or switched off' }

export default async function Fraud() {
  const { leads, links, codes, related, cases, partners, recoverable } = await load('/desk/fraud')
  return <><Head title="Fraud checks">Warnings for a person to judge. Nothing is blocked until you open a case.</Head>
    <section><h2>Cases</h2><p className="muted">While a case is open, the partner cannot be paid out. Commission keeps being recorded.</p>
      {cases.map((c: Row) => <article key={c.id} className="card"><h3>{c.org_name}: {c.subject}</h3>
        <p className="muted">Opened {day(c.opened_at)} by {c.opened_by_name}. {c.outcome ? `Closed ${day(c.closed_at)}: ${c.outcome}.` : 'Open.'}</p>
        {c.notes.map((n: Row, i: number) => <p key={i}><strong>{n.name}</strong> ({day(n.at)}): {n.body}</p>)}
        {c.outcome === 'confirmed' && recoverable.some((r: Row) => r.org_id === c.org_id) && <><p>Paid commission that can be taken back from later payouts:</p><ul className="todo">{recoverable.filter((r: Row) => r.org_id === c.org_id).map((r: Row) => <li key={r.id}><span><Money v={r.amount_minor} c={r.currency} />{r.invoice_ref && `, invoice ${r.invoice_ref}`}, {day(r.created_at)}</span><Open label="Take back"><Form to={{ path: `/desk/fraud/cases/${c.id}/recover`, done: 'Recorded' }} submit="Take back" danger confirm="Take this money back from their later payouts?"><input type="hidden" name="payableId" value={r.id} /><Field label="Reason the partner will see" wide><input name="reason" required /></Field></Form></Open></li>)}</ul></>}
        {!c.outcome && <><Form to={{ path: `/desk/fraud/cases/${c.id}/notes`, done: 'Note added' }} submit="Add note" quiet><Field label="Note" wide><textarea name="body" rows={2} required /></Field></Form>
          <Form to={{ path: `/desk/fraud/cases/${c.id}/close`, done: 'Case closed' }} submit="Close case" confirm="Close this case? Payouts start again."><Field label="Outcome"><select name="outcome"><option value="cleared">Nothing wrong</option><option value="confirmed">Abuse confirmed</option></select></Field>
            <Field label="Reason" wide><input name="reason" required /></Field></Form></>}</article>)}
      <h3>Open a case</h3><Form to={{ path: '/desk/fraud/cases', done: 'Case opened. Payouts are paused.' }} submit="Open case" confirm="Open a case? This partner will not be paid out until you close it.">
        <Field label="Partner"><select name="orgId" required>{partners.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="What is being checked" wide><input name="subject" required /></Field></Form></section>
    <section><h2>Flagged referrals</h2><Table cols={['Referral', 'Partner', 'Warnings', 'If nothing is wrong']} empty="No warnings." keys={leads.map((l: Row) => l.id)} rows={leads.map((l: Row) => [<><strong>{l.company_name}</strong><small>{l.ref}</small></>, l.partner_name, l.risks.join(', '),
      <Form key="c" to={{ path: `/desk/fraud/leads/${l.id}/clear`, done: 'Cleared' }} submit={`Clear ${l.ref}`} quiet><Field label="Reason"><input name="reason" required /></Field></Form>])} /></section>
    <section><h2>Unusual traffic</h2><p className="muted">Links with 100 or more visits in 30 days and fewer than one enquiry in 100. A shared office network can look like this too.</p>
      <Table cols={['Link', 'Partner', 'Visits', 'Busiest day', 'Enquiries']} empty="Nothing unusual." keys={links.map((l: Row) => l.id)} rows={links.map((l: Row) => [l.code, l.partner_name, l.visits, l.busiest, l.enquiries])} /></section>
    <section><h2>Codes that did not work</h2><Table cols={['Code', 'Why', 'Tries', 'Last']} empty="None in 30 days." keys={codes.map((c: Row) => c.code)} rows={codes.map((c: Row) => [c.code, WHY[c.reason], c.tries, day(c.last_day)])} /></section>
    <section><h2>Possibly related accounts</h2><p className="muted">Family members and colleagues can share these honestly.</p>
      <Table cols={['Shared', 'Accounts']} empty="No accounts share details." keys={related.map((r: Row) => r.what + r.names)} rows={related.map((r: Row) => [r.what, r.names])} /></section></>
}
