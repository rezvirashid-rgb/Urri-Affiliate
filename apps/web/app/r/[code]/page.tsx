import type { Metadata } from 'next'
import Link from 'next/link'
import { About, Enquire, Front, Material, placesOf, priceOf } from '@/components/front.tsx'
import { DealFacts, Head, Stars } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

type Props = { params: Promise<{ code: string }> }
const BROKEN: Record<string, string> = { unknown: 'We do not know this address. Check that it was copied in full.', paused: 'The person who shared it has paused it.', expired: 'It was made for a limited time, and that time is over.', unavailable: 'The product behind it is not available right now.' }
/** What a social site shows when someone posts this link. Reading it does not count as a visit. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await load(`/public/links/${encodeURIComponent((await params).code)}?preview=1`)
  if (found.broken) return { title: 'This link does not work' }
  const { page, product: p } = found, title = page.headline ?? p.name
  return { title, description: p.summary, openGraph: { title, description: p.summary, ...(p.image_file_id && process.env.APP_URL && { images: [`${process.env.APP_URL.replace(/\/$/, '')}/download/public/files/${p.image_file_id}`] }) } }
}
/** A partner's own page for one product. An enquiry sent here belongs to that partner. */
export default async function Referral({ params }: Props) {
  const { code } = await params
  const { page, product: p, content, broken } = await load(`/public/links/${encodeURIComponent(code)}`)
  if (broken) return <Front plain><Head title="This link does not work">{BROKEN[broken as string]}</Head>
    <p><Link className="button" href="/">See the products</Link></p><p>If someone shared it with you, ask them for a new one.</p></Front>
  return <Front plain><Head title={page.headline ?? p.name}>{page.headline ? `${p.name}. ${p.summary}` : p.summary}</Head>
    <div className="split"><div>
      {page.message && <p className="pre">{page.message}</p>}
      <section><h2>Talk to {page.partner_name}</h2><Enquire path="/public/enquiries" products={[p]} code={code} done={`Thank you. ${page.partner_name} received your enquiry (:ref).`} /></section>
      <About p={p}>{content.length > 0 && <section><h2>Read more</h2><Material items={content} files="public/files" /></section>}</About>
    </div><div><DealFacts rows={[['Your advisor', page.partner_ref ? <Link href={`/partners/${page.partner_ref}`}>{page.partner_name}</Link> : page.partner_name], ['Price', priceOf(p)], ['Rating', p.stars && <Stars v={p.stars} n={p.ratings} />], ['Made by', p.brand_name], ['Available in', placesOf(p.countries)]]} /></div></div></Front>
}
