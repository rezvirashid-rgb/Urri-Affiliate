import Link from 'next/link'
import { Filters, Front, Shelf } from '@/components/front.tsx'
import { load, me, search } from '@/lib/api.ts'

export default async function Storefront({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const q = await searchParams
  const user = await me()
  const { products, categories, industries } = await load(`/public/products?${search(q, 'q', 'category', 'industry', 'country', 'type', 'sort')}`)
  return <Front cover={<div className="spread">
    <div>
      <h1>Software and services that fit how you work.</h1>
      <p>Choose a product, see it live with your own questions, and get a written quote. One team stays with you from the first call to support.</p>
      <Link className="button" href="#products">See the products</Link>
    </div>
    <div className="leaf">
      <table><caption>From question to running system</caption>
        <tbody>{[['Ask', 'An advisor answers you'], ['See', 'A demo with your own questions'], ['Decide', 'A quote you accept online'], ['Start', 'Setup, invoices and support in your account']].map((r) => <tr key={r[0]}><td>{r[0]}</td><td>{r[1]}</td></tr>)}</tbody></table>
    </div></div>}>
    <h2 id="products">Products</h2>
    <Filters q={q} categories={categories} industries={industries} products />
    <Shelf products={products} href={(p) => `/products/${p.slug}`} empty="No product matches. Try fewer filters." />
    <p>Not sure which product fits? <Link href="/compare">Compare them</Link>, or <Link href="/partners">talk to a sales partner near you</Link>.</p>
    {!user && <p>Already a customer? <Link href="/register">Create an account</Link> with the same email address to see your orders.</p>}
  </Front>
}
