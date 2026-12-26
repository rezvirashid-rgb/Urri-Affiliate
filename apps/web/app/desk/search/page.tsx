import Link from 'next/link'
import { Empty, Head } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Search({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = (await searchParams).q ?? '', { results } = await load(`/desk/search?q=${encodeURIComponent(q)}`)
  return <><Head title="Search">Partners, customers, leads, deals and invoices.</Head>
    <form className="form" role="search"><label className="field wide"><span>Name, email or number</span><input type="search" name="q" defaultValue={q} minLength={2} required /></label><div className="form-end"><button className="button">Search</button></div></form>
    {q.length < 2 ? <Empty>Type at least two letters.</Empty> : results.length === 0 ? <Empty>Nothing matches.</Empty>
      : <ul className="todo">{results.map((r: Row, i: number) => <li key={i}><div><Link href={r.path}>{r.title}</Link><small>{r.what}{r.about ? `, ${r.about}` : ''}</small></div></li>)}</ul>}</>
}
