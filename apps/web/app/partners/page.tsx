import Link from 'next/link'
import { Filters, Front } from '@/components/front.tsx'
import { countryName, Empty, Head, label, Stars, Status } from '@/components/ui.tsx'
import { load, type Row, search } from '@/lib/api.ts'

export const metadata = { title: 'Sales partners' }
export default async function Partners({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const q = await searchParams
  const { partners, industries } = await load(`/public/partners?${search(q, 'country', 'industry')}`)
  return <Front><Head title="Sales partners">Independent people and firms who can advise you and stay with you after the sale.</Head>
    <Filters q={q} industries={industries} />
    {partners.length === 0 ? <Empty>No partner matches. Try fewer filters.</Empty> : <ul className="review">{partners.map((p: Row) => <li key={p.ref}>
      <div className="title"><h2><Link href={`/partners/${p.ref}`}>{p.name}</Link></h2>{p.verified && <Status v="verified" />}<small>{[p.partner_type && label(p.partner_type), countryName(p.country)].filter(Boolean).join(', ')}</small></div>
      {p.about && <p>{p.about}</p>}<p>{p.industries.length > 0 && `Knows ${p.industries.join(', ')}. `}{p.won} {p.won === 1 ? 'customer' : 'customers'} won. <Stars v={p.stars} /></p></li>)}</ul>}
    <p>Do you know businesses that need these products? <Link href="/register/partner">Become a sales partner</Link>.</p></Front>
}
