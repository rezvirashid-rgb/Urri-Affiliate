import { Field, Form, Open } from '@/components/form.tsx'
import { day, Head, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Qualified({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { product } = await searchParams
  const one = typeof product === 'string' && product ? product : ''
  const [{ people, exceptions }, { products, questions }] = await Promise.all([load('/desk/qualification'), load(`/desk/training-report${one ? `?product=${encodeURIComponent(one)}` : ''}`)])
  const { products: choices } = await load('/desk/content')
  return <><Head title="Who is qualified">Each seller passes in person. Allow an exception for a while, or withdraw a certificate, with a reason.</Head>
    <section><h2>Sellers</h2><Table cols={['Person', 'Partner', 'Course', 'Status', 'Valid until', 'Actions']} empty="Nobody has taken a test yet." rows={people.map((p: Row) => [p.person, p.partner, p.title,
      <Status key="s" v={p.qualified ? 'completed' : p.failed >= 3 ? 'failed' : 'waiting'} label={p.qualified ? 'Qualified' : p.failed >= 3 ? `Stuck after ${p.failed} tries` : 'Not qualified'} />, day(p.valid_until),
      p.qualified ? <Open key="w" label="Withdraw"><Form to={{ path: `/desk/qualification/${p.result_id}/withdraw`, done: 'Withdrawn' }} submit="Withdraw certificate" danger><Field label="Reason" wide><input name="reason" required /></Field></Form></Open>
        : <Open key="e" label="Allow for a while"><Form to={{ path: '/desk/qualification/exceptions', done: 'Allowed' }} submit="Allow"><input type="hidden" name="userId" value={p.user_id} /><input type="hidden" name="courseId" value={p.course_id} /><Field label="Days"><input name="days:int" type="number" min={1} max={365} defaultValue={14} required /></Field><Field label="Reason" wide><input name="reason" required /></Field></Form></Open>])} /></section>
    <section><h2>Exceptions now</h2><Table cols={['Person', 'Course', 'Until', 'Reason', 'Allowed by']} empty="No exceptions." rows={exceptions.map((e: Row) => [e.person, e.title, day(e.until), e.reason, e.given_by])} /></section>
    <section><h2>Training beside sales</h2><form method="get" className="form"><Field label="Product"><select name="product" defaultValue={one}><option value="">All products</option>{choices.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><div className="form-end"><button className="button quiet">Show</button></div></form><Table cols={['Product', { label: 'People qualified', num: true }, { label: 'Leads', num: true }, { label: 'Won', num: true }]} empty="No published products." rows={products.map((p: Row) => [p.name, p.certified, p.leads, p.won])} /></section>
    <section><h2>Questions people often get wrong</h2><Table cols={['Course', 'Question', { label: 'Wrong', num: true }, { label: 'Tests taken', num: true }]} empty="Nothing yet." rows={questions.map((q: Row) => [q.title, q.question, q.wrong, q.tries])} /></section></>
}
