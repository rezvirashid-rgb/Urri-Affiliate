import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { canOpen, day, Empty, Head, Status } from '@/components/ui.tsx'
import { GUIDES, type Guide } from '@/lib/guides.ts'
import { load, me, type Row } from '@/lib/api.ts'

export async function GuideText({ guide }: { guide: Guide }) {
  const user = await me()
  return <>
  <p>{guide.intro}</p>
  {guide.parts.map((p) => <div key={p.title}><h3>{p.title}</h3>{p.tasks.map((t) => <details className="open" key={t.title}><summary>{t.title}</summary><div>
    <ol className="bullets">{t.steps.map((s) => <li key={s}>{s}</li>)}</ol>{t.href && (!user || canOpen(user, t.href)) && <p><Link href={t.href}>Go there</Link></p>}</div></details>)}</div>)}</>
}

/** Common questions, grouped by topic. `q` narrows them to what the person typed. */
export function Faq({ articles, q = '' }: { articles: Row[]; q?: string }) {
  const found = articles.filter((a) => !q || `${a.topic} ${a.title} ${a.body}`.toLowerCase().includes(q.toLowerCase()))
  if (found.length === 0) return <Empty>{q ? 'No answer matches. Ask the community, or write to us.' : 'No answers yet.'}</Empty>
  return <>{[...new Set(found.map((a) => a.topic || 'More answers'))].map((topic) => <div key={topic}><h3>{topic}</h3>
    {found.filter((a) => (a.topic || 'More answers') === topic).map((a) => <details className="open" key={a.id}><summary>{a.title}</summary><div><p className="pre">{a.body}</p></div></details>)}</div>)}</>
}

export const SearchHelp = ({ q }: { q?: string }) => <form className="filters" role="search"><label>Search help<input type="search" name="q" defaultValue={q} /></label><button className="button quiet">Search</button></form>

const who = (p: Row) => `${p.from_team ? 'Team' : p.author}, ${day(p.created_at)}`
const BOARD: Record<string, string> = { partner: 'Partners', customer: 'Customers' }

export function Questions({ list, base, desk }: { list: Row[]; base: string; desk?: boolean }) {
  if (list.length === 0) return <Empty>No questions yet.</Empty>
  return <ul className="todo">{list.map((p) => <li key={p.id}><div><Link href={`${base}/${p.id}`}>{p.title}</Link>
    <small>{desk ? `${BOARD[p.board]}, ` : ''}{who(p)}{p.mine ? ' (you)' : ''}</small></div>
    <small>{p.status === 'held' ? <Status v="pending" label="Waiting for a check" /> : p.waiting > 0 && desk ? <Status v="pending" label="Reply to check" /> : p.answered ? <Status v="approved" label="Answered" /> : `${p.answers} ${p.answers === 1 ? 'reply' : 'replies'}`}</small></li>)}</ul>
}

/** The one help page of partners and customers: how to do things, common questions, and each other. */
export async function HelpCentre({ who: kind, q }: { who: 'partner' | 'customer'; q?: string }) {
  const [{ articles }, { questions }] = await Promise.all([load('/community/faq'), load(`/community${q ? `?q=${encodeURIComponent(q)}` : ''}`)])
  const guide = GUIDES[kind], words = q?.toLowerCase()
  const tasks = words ? guide.parts.map((p) => ({ ...p, tasks: p.tasks.filter((t) => `${t.title} ${t.steps.join(' ')}`.toLowerCase().includes(words)) })).filter((p) => p.tasks.length) : guide.parts
  const base = kind === 'partner' ? '/partner' : '/my'
  return <><Head title="Help">Guides, common questions, and questions other {kind === 'partner' ? 'partners' : 'customers'} have asked.</Head>
    <SearchHelp q={q} />
    <p className="moves"><a href="#guide">Guide</a><a href="#faq">Common questions</a><a href="#community">Community</a>
      <Link href={kind === 'partner' ? '/partner/support' : '/my/ask'}>{kind === 'partner' ? 'Write to our team' : 'Ask us about a product'}</Link></p>
    <section id="guide"><h2>{guide.name}</h2>{tasks.length ? <GuideText guide={{ ...guide, parts: tasks }} /> : <Empty>No guide step matches.</Empty>}
      <p><a href={`/download/guide/${kind}`} download>Download this guide</a></p></section>
    <section id="faq"><h2>Common questions</h2><Faq articles={articles} q={q} /></section>
    <section id="community"><h2>Community</h2>
      <Open label="Ask a question"><Form to={{ path: '/community', done: 'Posted', next: `${base}/help/community/:id` }} submit="Post question">
        <Field label="Your question" wide><input name="title" maxLength={160} required /></Field>
        <Field label="Details" hint="Do not include phone numbers or customer names" wide><textarea name="body" rows={5} required /></Field></Form></Open>
      <Questions list={questions} base={`${base}/help/community`} /></section></>
}

/** One question with its replies. */
export async function Question({ id, back, desk }: { id: string; back: string; desk?: boolean }) {
  const { question: q, answers } = await load(`/community/${encodeURIComponent(id)}`)
  const decide = (p: Row) => desk && <div className="moves">
    {p.status !== 'shown' && <Form to={{ method: 'PUT', path: `/community/${p.id}/status`, done: 'Published' }} submit="Publish"><input type="hidden" name="status" value="shown" /></Form>}
    {p.status !== 'removed' && <Form to={{ method: 'PUT', path: `/community/${p.id}/status`, done: 'Removed' }} submit="Remove" quiet danger><input type="hidden" name="status" value="removed" /></Form>}</div>
  const post = (p: Row) => <><p><small>{who(p)}{p.mine ? ' (you)' : ''}</small>{p.status === 'held' && <> <Status v="pending" label="Waiting for a check" /></>}{q.accepted_id === p.id && <> <Status v="approved" label="Solved it" /></>}</p><p className="pre">{p.body}</p>{decide(p)}</>
  return <><p><Link href={back}>Back to help</Link></p><Head title={q.title}>{desk ? `${BOARD[q.board]} community` : undefined}</Head>
    {post(q)}
    <section><h2>Replies</h2>{answers.length === 0 ? <Empty>No replies yet.</Empty> : <ul className="review">{answers.map((a: Row) => <li key={a.id}>{post(a)}
      {(q.mine || desk) && q.status === 'shown' && a.status === 'shown' && q.accepted_id !== a.id && <Form to={{ path: `/community/${q.id}/accept`, done: 'Marked' }} submit="This solved it" quiet><input type="hidden" name="answerId" value={a.id} /></Form>}</li>)}</ul>}</section>
    {q.status === 'shown' && <section><h2>Reply</h2><Form to={{ path: `/community/${q.id}/answers`, done: 'Reply posted' }} submit="Post reply"><Field label="Your reply" wide><textarea name="body" rows={4} required /></Field></Form></section>}</>
}
