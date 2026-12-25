import Link from 'next/link'
import { freeTimes } from '@/components/booking.tsx'
import { About, Ask, BookNow, Enquire, Front, Material, placesOf, priceOf, Shelf, TYPES } from '@/components/front.tsx'
import { DealFacts, Head, Stars } from '@/components/ui.tsx'
import { Form } from '@/components/form.tsx'
import { load, me, refCode, type Row } from '@/lib/api.ts'

type Props = { params: Promise<{ slug: string }> }
const read = async ({ params }: Props) => load(`/public/products/${encodeURIComponent((await params).slug)}`)
export async function generateMetadata(props: Props) { const { product: p } = await read(props); return { title: p.name, description: p.summary } }
export default async function Product(props: Props) {
  const [{ product: p, content, similar }, user, code, times] = await Promise.all([read(props), me(), refCode(), freeTimes()]), customer = user?.kind === 'customer', kinds = times.filter((k) => k.kind === 'demo' || k.kind === 'call')
  return <Front><Head title={p.name}>{p.summary}</Head>
    <div className="split"><div>
      <About p={p}>{content.length > 0 && <section><h2>Read more</h2><Material items={content} files="public/files" /></section>}</About>
      {kinds.length > 0 && (customer || !user) && <section id="book"><h2>See {p.name} live</h2><p>Pick a time. A product specialist shows it to you and answers your questions.</p><BookNow product={p} kinds={kinds} code={code} signedIn={customer} /></section>}
      <section><h2>Ask about {p.name}</h2>{customer ? <Ask products={[p]} /> : <><p>We answer by email. <Link href="/register">Create an account</Link> to follow your quotes, orders and support in one place.</p><Enquire path="/public/enquiries" products={[p]} code={code} /></>}</section>
    </div><div>
      <DealFacts rows={[['Price', priceOf(p)], ['Rating', p.stars && <Stars v={p.stars} n={p.ratings} />], ['Category', p.category], ['Type', TYPES.find(([v]) => v === p.product_type)?.[1]], ['Made for', p.industries.join(', ')], ['Company size', p.segments.join(', ')], ['Available in', placesOf(p.countries)], ['Made by', p.brand_name]]} />
      {customer ? <Form to={{ path: `/my/saved/${p.id}`, done: 'Saved in your account' }} submit="Save for later" quiet /> : !user && <p><Link href="/sell">Sell this product</Link> and earn a share of every payment.</p>}</div></div>
    {similar.length > 0 && <section className="similar"><h2>Similar products</h2><Shelf products={similar} href={(s) => `/products/${s.slug}`} empty="" /><p><Link href={`/compare?with=${[p, ...similar.slice(0, 2)].map((s: Row) => s.slug).join(',')}`}>Compare side by side</Link></p></section>}</Front>
}
