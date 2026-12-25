import { kindName } from '@/components/booking.tsx'
import { WeekInput, ZoneSelect } from '@/components/clock.tsx'
import { Field, Form } from '@/components/form.tsx'
import { Empty, Head, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
export default async function Hours() {
  const { calendar: c, hours, off, team } = await load('/desk/calendar'), links = await load<Row[]>('/desk/calendar/external'), zone = c?.time_zone ?? 'UTC'
  const date = (v: string, back = 0) => new Date(new Date(v).getTime() - back).toLocaleDateString('en-GB', { timeZone: zone, day: 'numeric', month: 'short', year: 'numeric' })
  return <><Head title="My hours">Customers and partners see free times only, never your name. Two people can never book the same time with you.</Head>
    {links.length > 0 && <section><h2>Your own calendar</h2><p className="muted">Times you are busy there cannot be booked, and meetings booked here appear in it.</p>
      {links.map((l: Row) => <div className="row" key={l.id}>{l.connected ? <><span>{l.name}: connected{l.error && <small> The last update failed: {l.error}</small>}</span><Form to={{ method: 'DELETE', path: '/desk/calendar/external', done: 'Disconnected' }} submit="Disconnect" quiet /></> : <a className="button quiet" href={`/desk/calendar/${l.id}/connect`}>Connect {l.name}</a>}</div>)}</section>}
    <section><h2>Working hours</h2><Form to={{ method: 'PUT', path: '/desk/calendar', done: 'Saved. People can book these hours now.' }} submit="Save my hours">
      <Field label="Time zone"><ZoneSelect value={c?.time_zone} /></Field>
      <Field label="Link to your meeting room" hint="For example your personal Zoom or Google Meet link. Without it, you add a link to each booking."><input name="meetingLink" type="url" placeholder="https://" defaultValue={c?.meeting_link ?? ''} /></Field>
      <WeekInput key={JSON.stringify(hours)} start={hours.map((h: Row) => ({ weekday: h.weekday, from: clock(h.from_minute), to: clock(h.to_minute) }))} />
      <Field label="Shortest notice, in hours"><input name="noticeHours:int" type="number" min={0} max={336} defaultValue={c?.notice_hours ?? 12} required /></Field>
      <Field label="Break between meetings, in minutes"><input name="bufferMinutes:int" type="number" min={0} max={120} defaultValue={c?.buffer_minutes ?? 10} required /></Field>
      <fieldset className="field wide"><legend>People may book me for</legend>{['demo', 'call', 'setup', 'review'].map((k) => <label className="check" key={k}><input type="checkbox" name="kinds:many" value={k} defaultChecked={!c || c.kinds.includes(k)} /><span>{kindName(k)}</span></label>)}</fieldset></Form></section>
    <section><h2>Time off</h2>{off.length === 0 ? <Empty>No time off planned.</Empty> : <ul className="todo">{off.map((o: Row) => <li key={o.id}><span>{date(o.starts_at)} to {date(o.ends_at, 1)}{o.note ? `, ${o.note}` : ''}</span><Form to={{ method: 'DELETE', path: `/desk/calendar/off/${o.id}`, done: 'Removed' }} submit="Remove" quiet /></li>)}</ul>}
      <Form to={{ path: '/desk/calendar/off', done: 'Time off saved. Meetings already planned in it: :booked.' }} submit="Add time off"><Field label="First day"><input name="from" type="date" required /></Field><Field label="Last day"><input name="to" type="date" required /></Field><Field label="Note" hint="Only your team sees it"><input name="note" /></Field></Form></section>
    <section><h2>The team</h2><Table cols={['Person', 'Time zone', { label: 'Hours a week', num: true }, { label: 'Meetings planned', num: true }]} empty="" rows={team.map((t: Row) => [t.name, t.time_zone ?? 'Not set', String(Math.round(t.minutes / 6) / 10), String(t.planned)])} /></section></>
}
