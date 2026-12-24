import Link from 'next/link'
import { amountOf, billing, Empty, Head, Status, Terms } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Products() {
  const products = await load<Row[]>('/partner/products')
  return <><Head title="Products">Open a product to read about it and apply to sell it.</Head>
    {products.length === 0 ? <Empty>No products are published yet.</Empty> :
      <ul className="shelf">{products.map((p) => <li key={p.id}>
        <div><h2><Link href={`/partner/products/${p.slug}`}>{p.name}</Link></h2><p>{p.summary}</p><small>{p.category}{p.brand_name ? `, by ${p.brand_name}` : ''}</small></div>
        <div><Terms components={p.components} currency={p.currency} /></div>
        <div><span className="price">{amountOf(p.price_minor, p.currency)}</span> <small>{billing(p.billing)}</small>{p.partnership_status && <div><Status v={p.partnership_status} label={{ applied: 'Application sent', approved: 'You sell this' }[p.partnership_status as string]} /></div>}</div>
      </li>)}</ul>}
  </>
}
