import Link from 'next/link'
import { Field, Form, Open } from '@/components/form.tsx'
import { BrandForm, Picture } from '@/components/studio.tsx'
import { sidesOf } from '@/components/brands.ts'
import { Empty, Head, Table } from '@/components/ui.tsx'
import { load, type Row, siteUrl } from '@/lib/api.ts'

export default async function Marketing() {
  const [{ templates, designs, brands, products }, site] = await Promise.all([load('/partner/marketing'), siteUrl()]), { brand, partner } = sidesOf(brands), file = (id?: string) => (id ? `/download/partner/marketing/files/${id}` : undefined)
  const words = (t: Row) => { const p = products.find((x: Row) => x.id === t.product_id) ?? products[0]; return (s: string) => (p ? s.replaceAll('{product}', p.name).replaceAll('{summary}', p.summary) : s) }
  return <><Head title="Marketing">Make posts and flyers from ready templates. Each one carries your own link and code, so you see what it brings.</Head>
    <section><h2>Your brand</h2><div className="brandline">{partner.logo ? <img src={partner.logo} alt={`Logo of ${partner.name}`} /> : <strong>{partner.name}</strong>}<span className="swatch" style={{ background: partner.colour }} /><span>{partner.contact ?? 'No contact line yet'}</span></div><BrandForm partner path="/partner/marketing/brand" colour={partner.colour!} contact={partner.contact} logo={partner.logo} /></section>
    <section><h2>Your posts and flyers</h2><Table cols={['Campaign', 'Product', { label: 'Visits', num: true }, { label: 'Enquiries', num: true }, { label: 'Sales won', num: true }]} empty="Choose a template below to make the first one." keys={designs.map((d: Row) => d.id)} rows={designs.map((d: Row) => [<><Link href={`/partner/marketing/${d.id}`}>{d.campaign}</Link><small>{d.headline}</small></>, d.product_name, String(d.visits), String(d.enquiries), String(d.won)])} /></section>
    <section><h2>Templates</h2>{templates.length === 0 ? <Empty>No templates for your products yet.</Empty> : products.length === 0 ? <p><Link href="/partner/products">Choose a product to sell</Link> first.</p> : <ul className="pieces">{templates.map((t: Row) => { const fill = words(t); return <li key={t.id} id={t.id}>
      <Picture width={480} label={`Template ${t.name}`} spec={{ format: t.format, layout: t.layout, colour: t.colour, picture: file(t.picture_file_id), headline: fill(t.headline), body: fill(t.body), action: fill(t.action), brand, partner, link: `${site}/r/example` }} />
      <h3>{t.name}</h3><small>{t.product_name ?? 'For every product'}</small>
      <Open label="Use this template"><Form to={{ path: '/partner/marketing/designs', next: '/partner/marketing/:id' }} submit="Start"><input type="hidden" name="templateId" value={t.id} />
        {!t.product_id && <Field label="Product" wide><select name="productId">{products.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
        <Field label="Name of your campaign" hint="Only you see it, for example Eid offer on Facebook" wide><input name="campaign" maxLength={80} required /></Field></Form></Open></li> })}</ul>}</section></>
}
