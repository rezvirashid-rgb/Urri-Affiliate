import Link from 'next/link'
import { About, Enquire, Front, Material, placesOf, priceOf, Shelf, TYPES } from '@/components/front.tsx'
import { DealFacts, Head, Stars } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

type Props = { params: Promise<{ slug: string }> }
const read = async ({ params }: Props) => load(`/public/products/${encodeURIComponent((await params).slug)}`)
export async function generateMetadata(props: Props) { const { product: p } = await read(props); return { title: p.name, description: p.summary } }
export default async function Product(props: Props) {
  const { product: p, content, company, similar } = await read(props)
  return <Front><Head title={p.name}>{p.summary}</Head>
    <div className="split"><div>
      <About p={p}>{content.length > 0 && <section><h2>Read more</h2><Material items={content} files="public/files" /></section>}</About>
      <section><h2>Ask about {p.name}</h2><p>A sales partner who knows this product will answer you.</p><Enquire path="/public/enquiries" products={[p]} /></section>
    </div><div>
      <DealFacts rows={[['Price', priceOf(p)], ['Rating', p.stars && <Stars v={p.stars} n={p.ratings} />], ['Category', p.category], ['Type', TYPES.find(([v]) => v === p.product_type)?.[1]], ['Made for', p.industries.join(', ')], ['Company size', p.segments.join(', ')], ['Available in', placesOf(p.countries)], ['Made by', p.brand_name && (company ? <Link href={`/companies/${company.ref}`}>{p.brand_name}</Link> : p.brand_name)]]} />
      <p><Link href="/register">Sell this product</Link> and earn a share of every payment.</p></div></div>
    {similar.length > 0 && <section className="similar"><h2>Similar products</h2><Shelf products={similar} href={(s) => `/products/${s.slug}`} empty="" /><p><Link href={`/compare?with=${[p, ...similar.slice(0, 2)].map((s: Row) => s.slug).join(',')}`}>Compare side by side</Link></p></section>}</Front>
}
