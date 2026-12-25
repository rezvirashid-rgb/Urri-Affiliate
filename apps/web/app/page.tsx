import Link from 'next/link'
import { Filters, Front, Shelf } from '@/components/front.tsx'
import { load, me, search } from '@/lib/api.ts'

export default async function Storefront({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const q = await searchParams
  const [{ products, categories, industries }, user] = await Promise.all([load(`/public/products?${search(q, 'q', 'category', 'industry', 'country', 'type', 'sort')}`), me()])
  return <Front cover={<div className="spread">
    <div>
      <h1>Bring us a customer.<br />Earn every time they pay.</h1>
      <p>Choose a product, introduce a business that needs it, and follow the deal, the payment and your share in one place.</p>
      {!user && <Link className="button" href="/register">Become a sales partner</Link>}
    </div>
    <div className="leaf">
      <table><caption>Example: one customer, a 10% share</caption>
        <thead><tr><th>Month</th><th className="num">They pay</th><th className="num">You earn</th></tr></thead>
        <tbody>{[['1', '1,000', '100'], ['2', '1,000', '100'], ['3 to 36', '34,000', '3,400'], ['After 3 years', '36,000', '3,600']].map((r) => <tr key={r[0]}><td>{r[0]}</td><td className="num">{r[1]}</td><td className="num">{r[2]}</td></tr>)}</tbody></table>
    </div></div>}>
    <h2 id="products">Products</h2>
    <Filters q={q} categories={categories} industries={industries} products />
    <Shelf products={products} href={(p) => `/products/${p.slug}`} empty="No product matches. Try fewer filters." />
    <p>Do you make a product or run a service? <Link href="/register?as=supplier">Offer it through us</Link>. Want to see who sells? <Link href="/partners">Meet the sales partners</Link>. Not sure which product fits? <Link href="/compare">Compare them</Link>.</p>
  </Front>
}
