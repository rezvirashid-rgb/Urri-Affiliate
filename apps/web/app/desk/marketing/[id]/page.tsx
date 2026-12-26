import { notFound } from 'next/navigation'
import { TemplateForm } from '@/components/studio.tsx'
import { Head } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const file = (id?: string) => (id ? `/download/desk/files/${id}` : undefined)
export default async function Template({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, { brand: b, templates, products }] = await Promise.all([params, load('/desk/marketing')]), t = templates.find((x: Row) => x.id === id)
  if (!t) notFound()
  return <><Head crumbs={[['Marketing', '/desk/marketing']]} title={t.name}>Changes to the picture, layout and colour also reach the pieces that partners already made. Their words stay.</Head>
    <TemplateForm brand={{ name: b.name, logo: file(b.logo_file_id), colour: b.colour ?? '#4338ca' }} products={products} picture={file(t.picture_file_id)} start={{ name: t.name, productId: t.product_id ?? undefined, format: t.format, layout: t.layout, colour: t.colour, headline: t.headline, body: t.body, action: t.action, caption: t.caption }} to={{ method: 'PUT', path: `/desk/marketing/templates/${id}`, done: 'Saved' }} submit="Save template" /></>
}
