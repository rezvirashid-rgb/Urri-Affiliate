import Link from 'next/link'
import { kindName } from '@/components/front.tsx'
import { day, Empty, Head, Status } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const KINDS = ['course', 'template', 'overview', 'deck', 'video', 'use_case', 'success_story', 'comparison', 'pricing_guide', 'objection', 'faq', 'script', 'email', 'social', 'brochure', 'technical']
const nameOf = (k: string) => (k === 'course' ? 'Course' : k === 'template' ? 'Marketing template' : kindName(k))
export default async function Library({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const f = await searchParams, asked = new URLSearchParams(Object.entries(f).filter((x): x is [string, string] => typeof x[1] === 'string' && x[1] !== ''))
  const { items, products } = await load(`/partner/library?${asked}`), industries = [...new Set((products as Row[]).flatMap((p) => p.industries as string[]))].sort()
  const fresh = items.filter((i: Row) => i.fresh).length
  return <><Head title="Library">Everything to learn, show, send and post. For products you do not sell yet, you see the public material.</Head>
    <form className="filters"><label>Search<input type="search" name="q" defaultValue={f.q ?? ''} placeholder="payroll, first call, brochure" /></label>
      <label>Product<select name="product" defaultValue={f.product ?? ''}><option value="">All products</option>{products.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>Type<select name="kind" defaultValue={f.kind ?? ''}><option value="">All types</option>{KINDS.map((k) => <option key={k} value={k}>{nameOf(k)}</option>)}</select></label>
      <label>Industry<select name="industry" defaultValue={f.industry ?? ''}><option value="">All industries</option>{industries.map((i) => <option key={i}>{i}</option>)}</select></label><button className="button quiet">Search</button></form>
    <p>{items.length} {items.length === 1 ? 'result' : 'results'}{fresh > 0 && `, ${fresh} added in the last two weeks`}{asked.size > 0 && <>. <Link href="/partner/library">Show everything</Link></>}</p>
    {items.length === 0 ? <Empty>Nothing fits. Try fewer words, or <Link href="/partner/support">ask us for it</Link>.</Empty> : <ul className="review">{items.map((i: Row) => <li key={`${i.kind}${i.id}`}>
      <div className="title"><h3>{i.kind === 'course' ? <Link href={`/partner/training/${i.id}`}>{i.title}</Link> : i.kind === 'template' ? <Link href={`/partner/marketing#${i.id}`}>{i.title}</Link> : i.title}</h3>{i.updated ? <Status v="active" label="Updated" /> : i.fresh && <Status v="active" label="New" />}<small>{[nameOf(i.kind), i.industry && `for ${i.industry}`, day(i.created_at)].filter(Boolean).join(', ')}</small></div>
      {i.updated && <p><small>This replaces an earlier version. Delete copies you saved of the old one.</small></p>}
      {i.product_name && <p><Link href={`/partner/products/${i.slug}`}>{i.product_name}</Link></p>}
      {i.body && i.kind !== 'template' && (i.body.length > 280 ? <details className="open"><summary>{i.body.slice(0, 120).trim()}…</summary><div><p className="pre">{i.body}</p></div></details> : <p className="pre">{i.body}</p>)}
      {(i.link || i.file_id) && <p>{i.link && <a href={i.link} target="_blank" rel="noreferrer">Open link</a>}{i.link && i.file_id && ', '}{i.file_id && <a href={`/download/account/files/${i.file_id}`}>Download file</a>}</p>}</li>)}</ul>}</>
}
