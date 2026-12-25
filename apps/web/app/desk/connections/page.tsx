import { Form } from '@/components/form.tsx'
import { day, Head, Status } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const SAID: Record<string, string> = { ready: 'Ready, needs your account', not_tested: 'Set, not tested', connected: 'Connected', failing: 'Failing' }

export default async function Connections() {
  const list = await load<Row[]>('/desk/connections')
  return <><Head title="Connections">Outside services. Keys are set on the server and are never shown or saved here.</Head>
    {list.map((c) => <section key={c.id}><h2>{c.name}</h2><p><Status v={c.state} label={SAID[c.state]} /> {c.does}</p>
      <p className="muted">{c.provider}. {c.steps}</p><p className="muted">Server settings: <code>{c.keys.join(', ')}</code></p>
      {c.detail && <p>Last test {day(c.checkedAt)}: {c.detail}</p>}
      {c.state !== 'ready' && <Form to={{ path: `/desk/connections/${c.id}/test`, done: 'Test passed' }} submit="Test" quiet />}</section>)}
  </>
}
