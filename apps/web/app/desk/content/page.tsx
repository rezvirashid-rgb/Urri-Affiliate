import { ContentFields } from '@/components/content.tsx'
import { Form, Open } from '@/components/form.tsx'
import { kindName } from '@/components/front.tsx'
import { day, Head, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Content() {
  const { published, products } = await load('/desk/content')
  return <><Head title="Sales material">What partners read, show and send. It cannot name a hidden supplier.</Head>
    {products.length > 0 && <Open label="Add material">{products.map((p: Row) => <Open key={p.id} label={p.name}><Form to={{ path: `/desk/products/${p.id}/content`, done: 'Published' }} submit="Publish material"><ContentFields kind /></Form></Open>)}</Open>}
    <section><h2>Published</h2><Table cols={['Material', 'Product', 'Added', 'Action']} empty="Nothing is published yet." keys={published.map((c: Row) => c.id)} rows={published.map((c: Row) => [<><strong>{c.title}</strong><small>{kindName(c.kind)}{c.industry ? `, for ${c.industry}` : ''}{c.file_id && <>, <a href={`/download/desk/files/${c.file_id}`}>file</a></>}</small></>, c.product_name, day(c.created_at), <Open key="d" label="Change"><Form to={{ path: `/desk/content/${c.id}/version`, done: 'New version published' }} submit="Publish new version"><ContentFields c={{ title: c.title, industry: c.industry, link: c.link }} /></Form><Form to={{ method: 'DELETE', path: `/desk/content/${c.id}`, done: 'Taken down' }} submit="Take down" quiet /></Open>])} /></section></>
}
