import { Field, Form } from '@/components/form.tsx'
import { day, Head, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const AUDIENCE: Record<string, string> = { all: 'All partners', individual: 'Individual partners', organization: 'Organizations' }

export default async function Announcements() {
  const { announcements } = await load('/desk/announcements'), today = new Date().toISOString().slice(0, 10)
  return <><Head title="Announcements">Shown on partners’ home page between the two dates, with a notice on the first day.</Head>
    <section><h2>New announcement</h2><Form to={{ path: '/desk/announcements', done: 'Published' }} submit="Publish">
      <Field label="Title" wide><input name="title" required /></Field><Field label="Message" wide><textarea name="body" rows={4} required /></Field>
      <Field label="For"><select name="audience"><option value="all">All partners</option><option value="individual">Individual partners</option><option value="organization">Organizations</option></select></Field>
      <Field label="Show from"><input type="date" name="startsOn" defaultValue={today} required /></Field><Field label="Until"><input type="date" name="endsOn" required /></Field></Form></section>
    <section><h2>All announcements</h2><Table cols={['Title', 'For', 'Dates', 'Action']} empty="None yet." keys={announcements.map((a: Row) => a.id)} rows={announcements.map((a: Row) => [<><strong>{a.title}</strong><small>{a.body}</small></>, AUDIENCE[a.audience], `${day(a.starts_on)} to ${day(a.ends_on)}`,
      a.ends_on >= today ? <Form key="e" to={{ method: 'DELETE', path: `/desk/announcements/${a.id}`, done: 'Stopped' }} submit={`Stop showing ${a.title}`} quiet /> : 'Ended'])} /></section></>
}
