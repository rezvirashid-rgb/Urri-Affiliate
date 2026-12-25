import { Field, Form } from '@/components/form.tsx'
import { day, Head } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Incentives() {
  const { manages, incentives } = await load('/account/incentives'), today = new Date().toISOString().slice(0, 10)
  return <><Head title="Incentives">{manages ? 'Goals you set for your own people. You give the reward yourself; the platform pays nothing for it.' : 'Goals your organization has set, and how far you are.'}</Head>
    {manages && <section><h2>New incentive</h2><Form to={{ path: '/account/incentives', done: 'Your team has been told' }} submit="Add incentive">
      <Field label="Name" wide><input name="name" required /></Field><Field label="Count"><select name="metric"><option value="referrals">Accepted referrals</option><option value="wins">Sales won</option></select></Field>
      <Field label="Target for each person"><input name="target" type="number" min={1} required /></Field><Field label="Reward" wide><input name="reward" required /></Field>
      <Field label="From"><input type="date" name="startsOn" defaultValue={today} required /></Field><Field label="To"><input type="date" name="endsOn" required /></Field></Form></section>}
    <section><h2>Incentives</h2>{!incentives.length && <p className="muted">None yet.</p>}
      {incentives.map((i: Row) => <article key={i.id} className="card"><h3>{i.name}</h3>
        <p className="muted">{i.target} {i.metric === 'wins' ? 'sales won' : 'accepted referrals'} from {day(i.starts_on)} to {day(i.ends_on)}. Reward: {i.reward}{i.stopped_at ? '. Stopped.' : i.ends_on < today ? '. Ended.' : ''}</p>
        <ul>{(i.people ?? []).map((p: Row) => <li key={p.id}>{p.name}: {p.done} of {i.target}{p.done >= i.target ? ', reached' : ''}</li>)}</ul>
        {manages && !i.stopped_at && i.ends_on >= today && <Form to={{ method: 'DELETE', path: `/account/incentives/${i.id}`, done: 'Stopped' }} submit={`Stop ${i.name}`} confirm="Stop this incentive? What people reached stays on record." quiet />}</article>)}</section></>
}
