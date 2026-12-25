import { Filters, Shelf } from '@/components/front.tsx'
import { Head, Stars, Status, Terms } from '@/components/ui.tsx'
import { load, search } from '@/lib/api.ts'

export default async function Products({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const q = await searchParams
  const { products, categories, industries } = await load(`/partner/products?${search(q, 'q', 'category', 'industry', 'country', 'type', 'sort')}`)
  return <><Head title="Products">Open a product to read about it and apply to sell it.</Head>
    <Filters q={q} categories={categories} industries={industries} products />
    <Shelf products={products} href={(p) => `/partner/products/${p.slug}`} empty="No product matches. Try fewer filters." middle={(p) => <><Terms components={p.components} currency={p.currency} /><Stars v={p.stars} n={p.ratings} /></>}
      note={(p) => p.partnership_status && <div><Status v={p.partnership_status} label={{ applied: 'Application sent', approved: 'You sell this', invited: 'You are invited' }[p.partnership_status as string]} /></div>} /></>
}
