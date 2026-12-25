import { Form } from '@/components/form.tsx'
import { Filters, Shelf } from '@/components/front.tsx'
import { Head, Stars, Status, Terms } from '@/components/ui.tsx'
import { load, me, search } from '@/lib/api.ts'

const AVAILABILITY: Record<string, string> = { unavailable: 'Temporarily unavailable', paused: 'Paused', discontinued: 'Discontinued' }
export default async function Products({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const q = await searchParams
  const [{ products, categories, industries }, user] = await Promise.all([load(`/partner/products?${search(q, 'q', 'category', 'industry', 'country', 'type', 'sort', 'rate', 'price', 'availability', 'show')}`), me()])
  const may = user!.can.includes('catalogue')
  return <><Head title="Products">Open a product to read about it and apply to sell it.</Head>
    <Filters q={q} categories={categories} industries={industries} products partner />
    {products.length > 1 && <form id="compare" action="/partner/products/compare" className="moves"><button className="button quiet">Compare the ticked products</button><small>Tick two to four.</small></form>}
    <Shelf products={products} href={(p) => `/partner/products/${p.slug}`} empty="No product matches. Clear the filters and try again."
      middle={(p) => <><Terms components={p.components} currency={p.currency} /><Stars v={p.stars} n={p.ratings} /></>}
      note={(p) => <>{p.availability !== 'active' && <div><Status v={p.availability === 'discontinued' ? 'cancelled' : 'pending'} label={AVAILABILITY[p.availability]} /></div>}
        {p.partnership_status && <div><Status v={p.partnership_status} label={{ applied: 'Application sent', approved: 'You sell this', invited: 'You are invited' }[p.partnership_status as string]} /></div>}
        <div><small>Code {p.code}</small></div>
        <label className="check"><input type="checkbox" name="with" value={p.slug} form="compare" />Compare<span className="sr"> {p.name}</span></label>
        {may && <Form to={{ method: 'PUT', path: `/partner/favourites/${p.id}`, done: p.favourite ? 'Removed from favourites' : 'Saved to favourites' }} submit={p.favourite ? '♥ Favourite' : '♡ Save'} quiet><input type="hidden" name="on:bool" value={String(!p.favourite)} /></Form>}</>} /></>
}
