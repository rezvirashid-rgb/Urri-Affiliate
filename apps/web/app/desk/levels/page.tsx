import { Field, Form } from '@/components/form.tsx'
import { day, Empty, Head } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Page() {
  const [{ levels, recommend, comments }, user] = await Promise.all([load('/desk/levels'), me()])
  return <><Head title="Levels and feedback">What partners reach by selling, and what customers say about us.</Head>
    <div className="split"><div>
      <section><h2>Would customers recommend us?</h2>{recommend.answers === 0 ? <Empty>No answers yet. Customers are asked after delivery.</Empty> : <>
        <p>{recommend.would} of {recommend.answers} would, {recommend.would_not} would not. Score {Math.round((recommend.would - recommend.would_not) / recommend.answers * 100)}.</p>
        <ul className="notes">{comments.map((c: Row) => <li key={c.ref}><strong>{c.score} out of 10</strong> <small>{c.ref}, {day(c.created_at)}</small>{c.comment && <p>{c.comment}</p>}</li>)}</ul></>}</section>
    </div><div>
      <section><h2>Partner levels</h2>{user!.role !== 'admin' ? <ul className="notes">{levels.map((l: Row) => <li key={l.position}><strong>{l.name}</strong> <small>from {l.min_sales} sales: {l.benefit}</small></li>)}</ul> :
        <Form to={{ method: 'PUT', path: '/desk/levels', done: 'Levels saved' }} submit="Save levels" keep>
          {[...levels, ...(levels.length < 6 ? [{} as Row] : [])].map((l: Row, i: number) => <fieldset key={i} className="field wide"><legend>{l.name ?? 'Another level'}</legend>
            <Field label="Name"><input name={`levels.${i}.name`} defaultValue={l.name} /></Field>
            <Field label="Paid sales needed"><input name={`levels.${i}.minSales:if`} inputMode="numeric" defaultValue={l.min_sales} /></Field>
            <Field label="Benefit" wide><input name={`levels.${i}.benefit:if`} defaultValue={l.benefit} /></Field>
            <label className="check wide"><input type="checkbox" name={`levels.${i}.prioritySupport:if`} value="true" defaultChecked={l.priority_support} /><span>Support requests are answered first</span></label>
          </fieldset>)}
        </Form>}</section>
    </div></div>
  </>
}
