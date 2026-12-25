import { type Bookable, Local, TimePicker } from '@/components/clock.tsx'
import { Field, Form, Open } from '@/components/form.tsx'
import { Status } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const NAMES: Record<string, string> = { demo: 'Demo', call: 'Call', setup: 'Setup session', review: 'Review' }
export const kindName = (kind: string) => NAMES[kind] ?? 'Meeting'
export const modeName = (mode: string) => (mode === 'online' ? 'Online' : mode === 'phone' ? 'By phone' : 'In person')
export const freeTimes = () => load<Bookable[]>('/public/times')
export const isOpen = (m: Row) => ['requested', 'scheduled', 'confirmed'].includes(m.status) && !(m.starts_at && new Date(m.starts_at) < new Date())
/** When a meeting is, on the reader's own clock. */
export const When = ({ m }: { m: Row }) => (m.starts_at ? <><Local at={m.starts_at} />, {m.minutes} minutes</> : <>{m.preferred_times ? `Suggested: ${m.preferred_times}` : 'We are finding a time'}</>)

/** Picks a free time. Shows nothing while nobody in the team has free hours. */
export function Book({ path, kinds, next, label = 'Book a meeting', attendees, children }: { path: string; kinds: Bookable[]; next?: string; label?: string; attendees?: boolean; children?: React.ReactNode }) {
  if (kinds.length === 0) return null
  return <Open label={label}><Form to={{ path, next, done: 'Booked (:ref). The details are on their way by email.' }} submit="Book this time">{children}<TimePicker kinds={kinds} />
    {attendees && <Field label="Who attends" hint="Names and roles only"><input name="attendees" /></Field>}
    <Field label="What should we talk about?" wide><textarea name="note" rows={2} /></Field></Form></Open>
}
export function Move({ path, m, kinds }: { path: string; m: Row; kinds: Bookable[] }) {
  const same = kinds.filter((k) => k.kind === m.kind)
  return same.length === 0 ? null : <Open label="Choose another time"><Form to={{ path, done: 'Moved. A new email is on its way.' }} submit="Move to this time"><TimePicker kinds={same} phone={false} /></Form></Open>
}
/** One meeting as its customer sees it. */
export function Meeting({ m, api, kinds, title, calendar }: { m: Row; api: string; kinds: Bookable[]; title?: string; calendar: string }) {
  const open = isOpen(m)
  return <>
    <div className="title"><h3>{title ?? kindName(m.kind)}{m.product_name && !title ? `, ${m.product_name}` : ''}</h3><Status v={m.status} /><small>{modeName(m.mode)}, <When m={m} /></small></div>
    {m.mode === 'phone' ? open && <p>We call {m.place}.</p> : m.place && <p>{m.place}</p>}
    {open && m.starts_at && <p>{m.meeting_link && <><a href={m.meeting_link} rel="noreferrer">Join the meeting</a>, </>}<a href={`/download${calendar}`}>{m.meeting_link ? 'add to calendar' : 'Add to calendar'}</a></p>}
    {open && <div className="moves"><Move path={`${api}/move`} m={m} kinds={kinds} /><Open label="Cancel this meeting"><Form to={{ path: `${api}/cancel`, done: 'Cancelled' }} submit="Cancel the meeting" danger /></Open></div>}</>
}
