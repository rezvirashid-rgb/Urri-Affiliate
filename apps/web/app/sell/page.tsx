import Link from 'next/link'
import { Front, How } from '@/components/front.tsx'

export const metadata = { title: 'Sell with us', description: 'Introduce businesses to our products and earn a share of what they pay.' }
export default function Sell() {
  return <Front cover={<div className="spread">
    <div>
      <h1>Bring us a customer.<br />Earn every time they pay.</h1>
      <p>Choose a product, introduce a business that needs it, and follow the deal, the payment and your share in one place.</p>
      <Link className="button" href="/register/partner">Become a sales partner</Link>
    </div>
    <div className="leaf">
      <table><caption>Example: one customer, a 10% share</caption>
        <thead><tr><th>Month</th><th className="num">They pay</th><th className="num">You earn</th></tr></thead>
        <tbody>{[['1', '1,000', '100'], ['2', '1,000', '100'], ['3 to 36', '34,000', '3,400'], ['After 3 years', '36,000', '3,600']].map((r) => <tr key={r[0]}><td>{r[0]}</td><td className="num">{r[1]}</td><td className="num">{r[2]}</td></tr>)}</tbody></table>
    </div></div>}>
    <h2>How it works</h2>
    <How list={[['Choose', 'Pick the products you want to sell. Each one shows your share before you start.'], ['Learn', 'Short lessons, sales material and answers to common questions prepare you for the first talk.'], ['Introduce', 'Register the business, or share your own link. The customer stays yours.'], ['Earn', 'You see each payment, how your share was calculated, and when it is paid out.']]} />
    <p><Link href="/#products">See the products</Link> or <Link href="/partners">meet the people who already sell them</Link>.</p>
  </Front>
}
