import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { Material } from '@/components/front.tsx'
import { day, Empty, Head, Status, Table } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

const COMMITMENT = 'I have passed the training for this product. I will describe it honestly, promise nothing it does not do, keep customer details private and follow the programme rules.'

export default async function Training() {
  const [{ courses, results, content }, path, { list, team }, user] = await Promise.all([load('/partner/training'), load('/partner/path'), load('/partner/assignments'), me().then((u) => u!)])
  const STEP: Record<string, string> = { apply: 'Apply to sell', learn: 'Take the course', commit: 'Sign the commitment', owner: 'Waiting for your owner to sign', sell: 'Ready to sell' }
  const passed = (id: string) => results.some((r: Row) => r.course_id === id && r.mine && r.passed && (!r.expires_at || new Date(r.expires_at) > new Date()))
  const groups = [...Map.groupBy(content as Row[], (c) => c.product_name as string)]
  return <><Head title="Training">Learn a product, pass its test, and use the ready material with your customers.</Head>
    <section><h2>My path to selling</h2>{path.length === 0 ? <Empty>Apply for a product to see your steps.</Empty> : <ul className="review">{path.map((p: Row) => <li key={p.id}><div className="title"><h3><Link href={`/partner/products/${p.slug}`}>{p.name}</Link></h3><Status v={p.step === 'sell' ? 'completed' : 'waiting'} label={STEP[p.step]} /></div>
      {p.step === 'learn' && <p><Link href={`/partner/training/${p.missing[0].id}`}>Next: {p.missing[0].title}</Link></p>}
      {p.step === 'commit' && <Open label="Read and sign"><Form to={{ path: '/partner/commitments', done: 'Signed' }} submit="Sign"><input type="hidden" name="productId" value={p.id} /><p className="wide">{COMMITMENT}</p><Field label="Your full name" wide><input name="name" defaultValue={user.name} required /></Field><label className="check wide"><input type="checkbox" name="accept:bool" required />I agree</label></Form></Open>}</li>)}</ul>}</section>
    {(list.length > 0 || team.length > 1) && <section><h2>Assigned training</h2><Table cols={['Person', 'Course', 'Due', 'Status']} empty="Nothing assigned." rows={list.map((a: Row) => [a.person, <Link key="l" href={`/partner/training/${a.course_id}`}>{a.title}</Link>, day(a.due_on), <Status key="s" v={a.done ? 'completed' : a.late ? 'failed' : 'waiting'} label={a.done ? 'Passed' : a.late ? 'Late' : 'Waiting'} />])} />
      {team.length > 1 && courses.length > 0 && <Open label="Assign a course"><Form to={{ path: '/partner/assignments', done: 'Assigned' }} submit="Assign"><Field label="Person"><select name="userId">{team.map((m: Row) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field><Field label="Course"><select name="courseId">{courses.map((c: Row) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></Field><Field label="Finish by"><input name="dueOn" type="date" required /></Field></Form></Open>}</section>}
    <section><h2>Courses</h2>{courses.length === 0 ? <Empty>No courses yet.</Empty> : <ul className="review">{courses.map((c: Row) => <li key={c.id}><div className="title"><h3><Link href={`/partner/training/${c.id}`}>{c.title}</Link></h3>{passed(c.id) ? <Status v="completed" label="Passed" /> : <Status v="waiting" label={`${c.done} of ${c.lessons} lessons read`} />}<small>{c.product_name ?? 'For every product'}</small></div><p>{c.summary}</p></li>)}</ul>}</section>
    <section><h2>Certificates of your team</h2><Table cols={['Person', 'Course', 'Result', 'Valid until']} empty="Pass a course to earn the first one." rows={results.map((r: Row) => [r.person, <>{r.title}<small>{r.ref}</small></>, <Status key="s" v={r.passed ? 'completed' : 'failed'} label={`${r.passed ? 'Passed' : 'Not passed'}, ${r.score_bps / 100}%`} />, r.passed ? day(r.expires_at) || 'No end date' : ''])} /></section>
    <section><h2>Sales material</h2><p><Link href="/partner/library">Search everything in the library</Link></p>{groups.length === 0 ? <Empty>Material appears here for the products you sell.</Empty> : groups.map(([name, items]) => <div key={name}><h3>{name}</h3><Material items={items} files="account/files" /></div>)}</section></>
}
