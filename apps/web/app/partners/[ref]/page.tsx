import { Front, placesOf } from '@/components/front.tsx'
import { countryName, day, DealFacts, Head, label, Stars, Status } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

export default async function Partner({ params }: { params: Promise<{ ref: string }> }) {
  const p = await load(`/public/partners/${encodeURIComponent((await params).ref)}`)
  return <Front><Head title={p.name}>{p.about}</Head>
    <DealFacts rows={[['Type', p.partner_type && label(p.partner_type)], ['Based in', countryName(p.country)], ['Works in', p.coverage.length > 0 && placesOf(p.coverage)], ['Industries', p.industries.join(', ')], ['Customers', p.segments.join(', ')], ['Checked by us', p.verified && <Status v="verified" />], ['Products sold', p.products], ['Customers won', p.won], ['Customer rating', p.stars && <Stars v={p.stars} />], ['Certified in', p.certified_in.join(', ')], ['Partner since', day(p.member_since)], ['Website', p.website && <a href={p.website} rel="noreferrer nofollow">{p.website}</a>]]} /></Front>
}
