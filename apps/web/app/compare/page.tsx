import Link from 'next/link'
import type { ReactNode } from 'react'
import { Front, placesOf, priceOf, TYPES } from '@/components/front.tsx'
import { Empty, Head, Stars, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export const metadata = { title: 'Compare products' }
export default async function Compare({ searchParams }: { searchParams: Promise<{ with?: string | string[] }> }) {
  const { with: asked } = await searchParams, all: Row[] = (await load('/public/products')).products
  const chosen = [...new Set([asked ?? []].flat().flatMap((x) => x.split(',')))].filter((s) => all.some((p) => p.slug === s)).slice(0, 4)
  const products: Row[] = (await Promise.all(chosen.map((slug) => load(`/public/products/${encodeURIComponent(slug)}`)))).map((x) => x.product)
  const list = (x?: string[]) => (x?.length ? <ul className="bullets">{x.map((v) => <li key={v}>{v}</li>)}</ul> : 'Not given')
  const facts: Array<[string, (p: Row) => ReactNode]> = [['Price', priceOf], ['Rating', (p) => (p.stars ? <Stars v={p.stars} n={p.ratings} /> : 'Not rated yet')], ['Type', (p) => TYPES.find(([v]) => v === p.product_type)?.[1]], ['Solves', (p) => p.details?.problems || 'Not given'],
    ['Does', (p) => list(p.details?.features)], ['Made for', (p) => [...p.industries, ...p.segments].join(', ') || 'Any business'], ['You need', (p) => p.details?.requirements || 'Not given'], ['Support', (p) => p.details?.support || 'Not given'], ['Available in', (p) => placesOf(p.countries)]]
  return <Front><Head title="Compare products">Choose up to four.</Head>
    <form className="filters">{[0, 1, 2, 3].map((n) => <label key={n}>Product {n + 1}<select name="with" defaultValue={chosen[n] ?? ''}><option value="">None</option>{all.map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}</select></label>)}<button className="button quiet">Compare</button></form>
    {products.length < 2 ? <Empty>Choose at least two products.</Empty> : <Table cols={['', ...products.map((p) => p.name as string)]} empty="" rows={[...facts.map(([name, of]) => [<strong key="n">{name}</strong>, ...products.map(of)]), ['', ...products.map((p) => <Link key={p.slug} href={`/products/${p.slug}`}>Ask about it</Link>)]]} />}</Front>
}
