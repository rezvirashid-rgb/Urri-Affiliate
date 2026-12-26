import { Field, Form } from './form.tsx'
import { Choices, day, label } from './ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export async function ReportEmails() {
  const { reports, chosen } = await load('/reports')
  return <section><h2>Reports by email</h2>
    {chosen.length > 0 && <ul className="todo">{chosen.map((c: Row) => <li key={c.id}><span>{label(c.report)}, each {c.every}<small>Next on {day(c.next_at)}</small></span><Form to={{ method: 'DELETE', path: `/reports/${c.id}`, done: 'Stopped' }} submit="Stop" quiet /></li>)}</ul>}
    <Form to={{ path: '/reports', done: 'Saved' }} submit="Send it to me" quiet><Field label="Report"><select name="report"><Choices from={reports.map((r: Row) => [r.key, label(r.title)])} /></select></Field>
      <Field label="How often"><select name="every"><Choices from={[['week', 'Each week'], ['month', 'Each month']]} /></select></Field></Form></section>
}
