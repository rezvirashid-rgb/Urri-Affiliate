import Link from 'next/link'
import { Empty, Head } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Search({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = (await searchParams).q ?? '', { results } = await load(`/partner/search?q=${encodeURIComponent(q)}`)
  return <><Head title="Search">Your products, referrals, deals and customers.</Head>
    <form className="filters" action="/partner/search" role="search" key={q}><label>Name or number<input type="search" name="q" defaultValue={q} minLength={2} maxLength={100} required /></label><button className="button quiet">Search</button></form>
    {q.length < 2 ? <Empty>Type at least two letters.</Empty> : results.length === 0 ? <Empty>Nothing of yours matches.</Empty>
      : <ul className="todo">{results.map((r: Row) => <li key={r.path}><div><Link href={r.path}>{r.title}</Link><small>{r.what}{r.about ? `, ${r.about}` : ''}</small></div></li>)}</ul>}</>
}
