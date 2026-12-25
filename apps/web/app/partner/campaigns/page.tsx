import Link from 'next/link'
import { day, Empty, Head, many, Status } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Campaigns() {
  const all = await load<Row[]>('/partner/campaigns')
  return <><Head title="Campaigns">Special offers on the products you can sell. Read the terms before you promote one.</Head>
    {all.length === 0 ? <Empty>No campaigns right now. <Link href="/partner/products">See the products</Link>.</Empty> : <ul className="review">{all.map((c) => <li key={c.id}>
      <div className="title"><h2>{c.title}</h2><Status v={c.state === 'open' ? 'active' : c.state === 'coming' ? 'pending' : 'expired'} label={c.state === 'open' ? (c.days_left === 0 ? 'Ends today' : `${many(c.days_left, 'day')} left`) : c.state === 'coming' ? 'Coming' : 'Ended'} />
        <small><Link href={`/partner/products/${c.product_slug}`}>{c.product_name}</Link>, {day(c.starts_on)} to {day(c.ends_on)}</small></div>
      <p className="pre">{c.terms}</p>
      {c.eligibility && <p><strong>Who it is for:</strong> {c.eligibility}</p>}
      {c.special_rules && <p><strong>Commission rules:</strong> {c.special_rules}</p>}
    </li>)}</ul>}</>
}
