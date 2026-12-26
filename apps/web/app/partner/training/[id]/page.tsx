import Link from 'next/link'
import { Form } from '@/components/form.tsx'
import { day, Head, Status } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'
import { lang } from '@/lib/i18n.ts'

export default async function Course({ params }: { params: Promise<{ id: string }> }) {
  const id = encodeURIComponent((await params).id)
  const [{ course: c, results }, paper, bn] = await Promise.all([load(`/partner/courses/${id}`), load(`/partner/courses/${id}/paper`), lang().then((l) => l === 'bn')])
  const pick = <T,>(english: T, bangla: T | undefined): T => (bn && bangla && (!Array.isArray(bangla) || bangla.length) ? bangla : english)
  const base = `/partner/courses/${c.id}`, all = c.lessons_done.length >= c.lessons.length, mine = results.find((r: Row) => r.mine && r.passed)
  return <><Head crumbs={[['Training', '/partner/training']]} title={pick(c.title, c.title_bn)}>{c.summary}</Head>
    {mine && <p className="sealed">Certificate {mine.ref}: {mine.person} passed on {day(mine.taken_at)} with {mine.score_bps / 100}%.{mine.expires_at && ` Valid until ${day(mine.expires_at)}.`} <Link href={`/certificate/${mine.ref}`}>Open the certificate to share</Link></p>}
    {c.lessons.map((l: Row, i: number) => { const done = c.lessons_done.includes(i); return <section className="lesson" key={i}><h2>{pick(l.title, l.titleBn)}</h2><p className="pre">{pick(l.body, l.bodyBn)}</p>{l.contentId && <p><Link href="/partner/library">Read the library item for this lesson</Link></p>}{l.link && <p><a href={l.link} target="_blank" rel="noreferrer">Open the video or page</a></p>}{done ? <Status v="completed" label="Read" /> : <Form to={{ path: `${base}/lessons`, done: 'Saved' }} submit="I have read this" quiet><input type="hidden" name="lesson:int" value={i} /></Form>}</section> })}
    <section><h2>Test</h2>{!all ? <p>Read every lesson to open the test.</p> : <><p>You need {c.pass_bps / 100}% to pass.</p><Form to={{ path: `${base}/test` }} submit="Finish test">
      {paper.length === 0 && <input type="hidden" name="answers:json" value="[]" />}
      {paper.map((q: Row, i: number) => <fieldset className="answers wide" key={i}><legend>{pick(q.prompt, q.promptBn)}</legend>{pick<string[]>(q.options, q.optionsBn).map((o: string, n: number) => <label className="check" key={n}><input type="radio" name={`answers.${i}:int`} value={n} required />{o}</label>)}</fieldset>)}</Form></>}</section></>
}
