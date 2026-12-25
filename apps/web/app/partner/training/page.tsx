import Link from 'next/link'
import { Material } from '@/components/front.tsx'
import { day, Empty, Head, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Training() {
  const { courses, results, content } = await load('/partner/training')
  const passed = (id: string) => results.some((r: Row) => r.course_id === id && r.mine && r.passed && (!r.expires_at || new Date(r.expires_at) > new Date()))
  const groups = [...Map.groupBy(content as Row[], (c) => c.product_name as string)]
  return <><Head title="Training">Learn a product, pass its test, and use the ready material with your customers.</Head>
    <section><h2>Courses</h2>{courses.length === 0 ? <Empty>No courses yet.</Empty> : <ul className="review">{courses.map((c: Row) => <li key={c.id}><div className="title"><h3><Link href={`/partner/training/${c.id}`}>{c.title}</Link></h3>{passed(c.id) ? <Status v="completed" label="Passed" /> : <Status v="waiting" label={`${c.done} of ${c.lessons} lessons read`} />}<small>{c.product_name ?? 'For every product'}</small></div><p>{c.summary}</p></li>)}</ul>}</section>
    <section><h2>Certificates of your team</h2><Table cols={['Person', 'Course', 'Result', 'Valid until']} empty="Pass a course to earn the first one." rows={results.map((r: Row) => [r.person, <>{r.title}<small>{r.ref}</small></>, <Status key="s" v={r.passed ? 'completed' : 'failed'} label={`${r.passed ? 'Passed' : 'Not passed'}, ${r.score_bps / 100}%`} />, r.passed ? day(r.expires_at) || 'No end date' : ''])} /></section>
    <section><h2>Sales material</h2><p><Link href="/partner/library">Search everything in the library</Link></p>{groups.length === 0 ? <Empty>Material appears here for the products you sell.</Empty> : groups.map(([name, items]) => <div key={name}><h3>{name}</h3><Material items={items} files="account/files" /></div>)}</section></>
}
