import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { MoneyRules } from '@/components/money-rules.tsx'
import { Head, moment, Status, Table, Older } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Records({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const page = Math.max(1, Number((await searchParams).page) || 1)
  const [settings, audit, jobs] = await Promise.all([load<Row[]>('/desk/settings'), load<Row[]>(`/desk/audit?page=${page}`), load<Row[]>('/desk/jobs')])
  return <><Head title="Records">Rules in force, and everything that happened. Records cannot be edited or deleted.</Head>
    <MoneyRules settings={settings as any} />
    <section><h2>Rules</h2><Table cols={['Rule', 'Value', 'Change']} empty="No settings." keys={settings.map((x: Row) => x.key)} rows={settings.map((s) => {
      const percent = s.key.endsWith('_bps'), yes = s.label.includes('1 = yes'); const label = s.label.replace(/ \(.*\)/, '')
      return [label, percent ? `${s.value / 100}%` : yes ? (s.value ? 'Yes' : 'No') : s.label.includes('(whole') ? s.value : s.label.includes('(years') ? (s.value ? `${s.value} years` : 'Kept') : `${s.value} days`, <Open key="o" label="Change"><Form to={{ method: 'PUT', path: '/desk/settings', done: 'Saved' }} submit="Save rule"><input type="hidden" name="key" value={s.key} />{yes ? <Field label="New value"><select name="value:int" defaultValue={s.value}><option value="1">Yes</option><option value="0">No</option></select></Field> : <Field label={percent ? 'New value, %' : 'New value in days'}><input name={percent ? 'value:percent' : 'value:int'} required /></Field>}</Form></Open>]
    })} /></section>
    <section><h2>Timed jobs</h2><Table cols={['Job', 'Last worked', 'State']} empty="Nothing has run yet." keys={jobs.map((j) => j.name)} rows={jobs.map((j) => [j.name.replaceAll('_', ' '), j.last_ok ? moment(j.last_ok) : '-', j.failures ? <><Status v="failed" label={`Failed ${j.failures} times`} /><small>{j.error}</small></> : <Status v="completed" label="Working" />])} /></section>
    <section><h2>Events, 200 to a page</h2><Table cols={['When', 'What', 'Who']} empty="Nothing recorded yet." rows={audit.map((e) => [moment(e.at), e.opportunity_id ? <Link key="l" href={`/desk/deals/${e.opportunity_id}`}>{e.summary}</Link> : e.summary, [e.actor, e.actor_org].filter(Boolean).join(', ')])} /></section><Older path="/desk/records" page={page} count={audit.length} /></>
}
