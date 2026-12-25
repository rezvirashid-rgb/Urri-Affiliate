import Link from 'next/link'
import { Form, Open } from '@/components/form.tsx'
import { BrandForm, Picture, TemplateForm } from '@/components/studio.tsx'
import { Empty, Head, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const file = (id?: string) => (id ? `/download/desk/files/${id}` : undefined)
export default async function Marketing() {
  const { brand: b, templates, products, campaigns } = await load('/desk/marketing'), brand = { name: b.name, logo: file(b.logo_file_id), colour: b.colour ?? '#a31f2b' }
  const sample = (t: Row) => { const p = products.find((x: Row) => x.id === t.product_id) ?? products[0]; return (s: string) => (p ? s.replaceAll('{product}', p.name).replaceAll('{summary}', p.summary) : s) }
  return <><Head title="Marketing">Templates that partners turn into their own posts and flyers. Your logo, colours and pictures stay as you set them.</Head>
    <section><h2>Your brand</h2><div className="brandline">{brand.logo ? <img src={brand.logo} alt={`Logo of ${brand.name}`} /> : <strong>{brand.name}</strong>}<span className="swatch" style={{ background: brand.colour }} /></div><BrandForm path="/desk/marketing/brand" colour={brand.colour} logo={brand.logo} /></section>
    <section><h2>Templates</h2><Open label="Add a template"><TemplateForm brand={brand} products={products} to={{ path: '/desk/marketing/templates', done: 'Published. Partners can use it now.' }} submit="Publish template" /></Open>
      {templates.length === 0 ? <Empty>No templates yet.</Empty> : <ul className="pieces">{templates.map((t: Row) => { const fill = sample(t); return <li key={t.id}><Picture width={480} label={`Template ${t.name}`} spec={{ format: t.format, layout: t.layout, colour: t.colour, picture: file(t.picture_file_id), headline: fill(t.headline), body: fill(t.body), action: fill(t.action), brand, partner: { name: 'Partner name', contact: 'Phone or email', colour: '#17263a' }, link: 'https://example.com/r/partner' }} />
        <h3>{t.name}</h3><small>{t.product_name ?? 'For every product'}, used {t.used} {t.used === 1 ? 'time' : 'times'}</small><Link href={`/desk/marketing/${t.id}`}>Edit</Link><Form to={{ method: 'DELETE', path: `/desk/marketing/templates/${t.id}`, done: 'Taken down' }} submit="Take down" quiet /></li> })}</ul>}</section>
    <section><h2>What partners&apos; links bring</h2><Table cols={['Campaign', 'Partner', 'Product', { label: 'Visits', num: true }, { label: 'Enquiries', num: true }, { label: 'Sales won', num: true }]} empty="Partners have not made a link yet." keys={campaigns.map((c: Row) => c.id)} rows={campaigns.map((c: Row) => [<>{c.campaign}{c.template_name && <small>{c.template_name}</small>}</>, <Link key="p" href={`/desk/organizations/${c.partner_id}`}>{c.partner_name}</Link>, c.product_name, String(c.visits), String(c.enquiries), String(c.won)])} /></section></>
}
