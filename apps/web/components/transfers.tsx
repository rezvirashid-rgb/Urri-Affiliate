import { Field, Form } from '@/components/form.tsx'
import { day, Status } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

const STATE: Record<string, string> = { asked: 'Waiting for the new organization', accepted: 'Waiting for the platform', moved: 'Moved', declined: 'Declined', withdrawn: 'Withdrawn' }

/** A member's own request to move organization. Personal accounts have nothing to move. */
export async function MyTransfer() {
  if ((await me())!.accountType === 'individual') return null
  const { mine } = await load('/account/transfers'), waiting = mine.find((t: Row) => t.status === 'asked' || t.status === 'accepted')
  return <section><h2>Move to another organization</h2>
    <p className="muted">The new organization accepts you, then the platform checks your contracts and decides. Your referrals and earnings so far stay with this organization, and money it owes you has to be paid first.</p>
    {mine.length > 0 && <ul className="notes">{mine.map((t: Row) => <li key={t.id}>{t.to_name}, {day(t.asked_at)}: <Status v={t.status} label={STATE[t.status]} />{t.note && ` ${t.note}`}</li>)}</ul>}
    {waiting ? <Form to={{ method: 'DELETE', path: `/account/transfers/${waiting.id}`, done: 'Withdrawn' }} submit="Withdraw request" quiet />
      : <Form to={{ path: '/account/transfers', done: 'Sent to the organization' }} submit="Ask to move"><Field label="Their organization code"><input name="code" required /></Field><Field label="Reason" wide><input name="reason" required /></Field></Form>}</section>
}

/** People asking to join, for an owner or admin to accept. */
export async function ArrivingMembers() {
  const user = (await me())!
  if (user.accountType === 'individual' || !user.can.includes('team')) return null
  const { arriving } = await load('/account/transfers')
  if (!arriving.length) return null
  return <section><h2>Asking to join from another organization</h2><ul className="review">{arriving.map((t: Row) => <li key={t.id}><div className="title"><h3>{t.user_name}</h3><small>Now with {t.from_name}</small></div><p>{t.reason}</p>
    <div className="inline"><Form to={{ path: `/account/transfers/${t.id}`, done: 'Sent to the platform' }} submit={`Accept ${t.user_name}`}><input type="hidden" name="accept:bool" value="true" /></Form>
      <Form to={{ path: `/account/transfers/${t.id}`, done: 'Declined' }} submit={`Decline ${t.user_name}`} quiet><input type="hidden" name="accept:bool" value="false" /></Form></div></li>)}</ul></section>
}
