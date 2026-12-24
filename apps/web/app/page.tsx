import Link from 'next/link'
import { amountOf, billing, Empty } from '@/components/ui.tsx'
import { homeOf, load, me, PLATFORM, type Row } from '@/lib/api.ts'

export default async function Storefront() {
  const [products, user] = await Promise.all([load<Row[]>('/public/products'), me()])
  return (
    <div className="front">
      <div className="cover">
        <header><strong className="brand">{PLATFORM}</strong><nav>{user ? <Link href={homeOf(user.kind)}>Open your account</Link> : <Link href="/login">Sign in</Link>}</nav></header>
        <div className="spread">
          <div>
            <h1>Bring us a customer.<br />Earn every time they pay.</h1>
            <p>Choose a product, introduce a business that needs it, and follow the deal, the payment and your share in one place.</p>
            {!user && <Link className="button" href="/register">Become a sales partner</Link>}
          </div>
          <div className="leaf">
            <table><caption>Example: one customer, a 10% share</caption>
              <thead><tr><th>Month</th><th className="num">They pay</th><th className="num">You earn</th></tr></thead>
              <tbody>{[['1', '1,000', '100'], ['2', '1,000', '100'], ['3 to 36', '34,000', '3,400'], ['After 3 years', '36,000', '3,600']].map((r) => <tr key={r[0]}><td>{r[0]}</td><td className="num">{r[1]}</td><td className="num">{r[2]}</td></tr>)}</tbody></table>
          </div>
        </div>
      </div>
      <main className="inside">
        <h2>Products you can sell</h2>
        {products.length === 0 ? <Empty>No products are published yet.</Empty> :
          <ul className="shelf">{products.map((p) => <li key={p.id}><div><h3>{p.name}</h3><p>{p.summary}</p></div><div><span>{p.category}</span>{p.brand_name && <small><br />By {p.brand_name}</small>}</div><div><span className="price">{amountOf(p.price_minor, p.currency)}</span> <small>{billing(p.billing)}</small></div></li>)}</ul>}
        <p>Do you make a product or run a service? <Link href="/register?as=supplier">Offer it through us</Link>.</p>
      </main>
    </div>
  )
}
