import Link from 'next/link'
import { placesOf, priceOf } from '@/components/front.tsx'
import { Empty, Head, Terms } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

/** Up to four products side by side, with what each would pay. */
export default async function Compare({ searchParams }: { searchParams: Promise<{ with?: string | string[] }> }) {
  const asked = [(await searchParams).with ?? []].flat().flatMap((s) => s.split(',')).filter(Boolean)
  const { products } = await load('/partner/products')
  const chosen = asked.slice(0, 4).map((slug) => products.find((p: Row) => p.slug === slug)).filter(Boolean) as Row[]
  const rows: Array<[string, (p: Row) => React.ReactNode]> = [
    ['Price', priceOf], ['Your commission', (p) => <Terms components={p.components} currency={p.currency} />],
    ['Features', (p) => (p.details.features?.length ? <ul>{p.details.features.map((f: string) => <li key={f}>{f}</li>)}</ul> : 'Not listed')],
    ['Available in', (p) => placesOf(p.countries)], ['Can you sell it?', (p) => (p.partnership_status === 'approved' ? 'Yes' : p.training_required ? 'Apply, then pass the training' : 'Apply first')],
    ['Availability', (p) => (p.availability === 'active' ? 'Active' : p.availability)],
  ]
  return <><Head title="Compare products"><Link href="/partner/products">Back to products</Link></Head>
    {asked.length > 4 && <p className="notice">Only the first four are shown.</p>}
    {new Set(chosen.map((p) => p.currency)).size > 1 && <p className="notice">These products are priced in different currencies, so compare prices with care.</p>}
    {chosen.length < 2 ? <Empty>Tick at least two products on the products page, then choose Compare.</Empty> :
      <div className="scroll" role="region" aria-label="Comparison" tabIndex={0}><table><thead><tr><th scope="col">About</th>{chosen.map((p) => <th scope="col" key={p.slug}><Link href={`/partner/products/${p.slug}`}>{p.name}</Link></th>)}</tr></thead>
        <tbody>{rows.map(([name, of]) => <tr key={name}><th scope="row">{name}</th>{chosen.map((p) => <td key={p.slug}>{of(p)}</td>)}</tr>)}</tbody></table></div>}</>
}
