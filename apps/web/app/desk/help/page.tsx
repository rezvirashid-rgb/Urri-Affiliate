import { Field, Form, Open } from '@/components/form.tsx'
import { Choices, Empty, Head } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const FOR: Array<[string, string]> = [['partner', 'Partners'], ['customer', 'Customers'], ['both', 'Everyone']]
const Fields = ({ a }: { a?: Row }) => <><Field label="Topic" hint="Answers are grouped under it"><input name="topic" maxLength={60} defaultValue={a?.topic} /></Field><Field label="Question" wide><input name="title" defaultValue={a?.title} required /></Field><Field label="Answer" wide><textarea name="body" rows={5} defaultValue={a?.body} required /></Field>
  <Field label="For"><select name="audience" defaultValue={a?.audience}><Choices from={FOR} /></select></Field></>

export default async function Help() {
  const { articles } = await load('/desk/help-articles')
  return <><Head title="Help answers">Shown to people while they write a request.</Head>
    <Open label="Add an answer"><Form to={{ path: '/desk/help-articles', done: 'Answer added' }} submit="Add answer"><Fields /></Form></Open>
    {articles.length === 0 ? <Empty>No answers yet.</Empty> : <ul className="review">{articles.map((a: Row) => <li key={a.id}>
      <div className="title"><h2>{a.title}</h2><small>{[a.topic, FOR.find(([v]) => v === a.audience)?.[1]].filter(Boolean).join(', ')}</small></div><p className="pre">{a.body}</p>
      <div className="moves"><Open label="Change"><Form to={{ method: 'PUT', path: `/desk/help-articles/${a.id}`, done: 'Saved' }} submit="Save answer" keep><Fields a={a} /></Form></Open>
        <Form to={{ method: 'DELETE', path: `/desk/help-articles/${a.id}`, done: 'Removed' }} submit="Remove" quiet /></div></li>)}</ul>}</>
}
