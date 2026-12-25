import { Front, Shelf } from '@/components/front.tsx'
import { countryName, DealFacts, Head, Status } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

export default async function Company({ params }: { params: Promise<{ ref: string }> }) {
  const { company: c, products } = await load(`/public/companies/${encodeURIComponent((await params).ref)}`)
  return <Front><Head title={c.name}>{c.about}</Head>
    <DealFacts rows={[['Country', countryName(c.country)], ['Website', c.website && <a href={c.website} rel="noreferrer nofollow">{c.website}</a>], ['Checked by us', c.verified && <Status v="verified" />]]} />
    <section><h2>Products</h2><Shelf products={products} href={(p) => `/products/${p.slug}`} empty="Nothing on sale." /></section></Front>
}
