import { ContentFields } from '@/components/content.tsx'
import { Field, Form, Open } from '@/components/form.tsx'
import { kindName } from '@/components/front.tsx'
import { day, Empty, Head, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Content() {
  const { waiting, published, products } = await load('/desk/content')
  return <><Head title="Sales material">Partners see an item only after you publish it here.</Head>
    <section><h2>To check</h2>{waiting.length === 0 ? <Empty>Nothing is waiting.</Empty> : <ul className="review">{waiting.map((c: Row) => <li key={c.id}>
      <div className="title"><h3>{c.title}</h3><small>{kindName(c.kind)} from {c.org_name} for {c.product_name ?? c.offer_title}, {day(c.created_at)}</small></div>
      {c.brand_mode === 'platform' && <p className="notice">Partners must not learn who the company is. Remove its name, logo, links and file details before you publish.</p>}
      {c.file_id && <p><a href={`/download/desk/files/${c.file_id}`}>Open the file</a></p>}
      <Open label="Check and publish"><Form to={{ path: `/desk/content/${c.id}/approve`, done: 'Published' }} submit="Publish material"><ContentFields c={c} />{!c.product_name && <Field label="Product"><select name="productId">{products.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}</Form></Open>
      <Open label="Send back"><Form to={{ path: `/desk/content/${c.id}/reject`, done: 'Sent back' }} submit="Send back" danger><Field label="What should change" wide><input name="reason" required /></Field></Form></Open></li>)}</ul>}</section>
    <section><h2>Published</h2><Table cols={['Material', 'Product', 'Added', 'Action']} empty="Nothing is published yet." keys={published.map((c: Row) => c.id)} rows={published.map((c: Row) => [<><strong>{c.title}</strong><small>{kindName(c.kind)}{c.industry ? `, for ${c.industry}` : ''}{c.file_id && <>, <a href={`/download/desk/files/${c.file_id}`}>file</a></>}</small></>, c.product_name, day(c.created_at), <Form key="d" to={{ method: 'DELETE', path: `/desk/content/${c.id}`, done: 'Taken down' }} submit="Take down" quiet />])} /></section></>
}
