import Link from 'next/link'
import { Field, Form, Open, SheetInput } from '@/components/form.tsx'
import { Health } from '@/components/account.tsx'
import { PROSPECT, ProspectFields } from '@/components/prospect.tsx'
import { countryName, day, Empty, Head, Status, Table, many } from '@/components/ui.tsx'
import { active, Filters, matches } from '@/components/filters.tsx'
import { load, type Row } from '@/lib/api.ts'

const COLUMNS = { name: ['name', 'company', 'company name'], country: ['country', 'country code'], website: ['website', 'site'], industry: ['industry'], size: ['size', 'company size'], city: ['city'], requirement: ['requirement', 'need', 'needs'], notes: ['notes', 'note'], origin: ['origin', 'source'] }
export default async function Customers({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const [params, { prospects, links, products, team }, bought] = await Promise.all([searchParams, load('/partner/prospects'), load<Row[]>('/partner/customers')])
  const on = active(params), shown = prospects.filter((p: Row) => matches(on.q, p.name, p.industry, p.product_name))
  return <><Head title="My customers">Businesses you know. Nobody else sees this list.</Head>
    {prospects.length > 0 && <Filters path="/partner/customers" on={on} search="Company, industry or product" />}
    <Table cols={['Company', 'Interested in', 'Status', 'People', 'Added']} empty={on.q ? 'Nothing matches these filters.' : 'Add the first business you want to help.'} rows={shown.map((p: Row) => [<><Link href={`/partner/customers/${p.id}`}>{p.name}</Link><small>{[countryName(p.country), p.industry, p.enquiry_ref && `asked through your link, ${p.enquiry_ref}`].filter(Boolean).join(', ')}</small></>, p.product_name ?? '', <Status key="s" v={p.status} label={PROSPECT.find(([k]) => k === p.status)?.[1]} />, p.contacts, day(p.created_at)])} />
    <div className="moves"><Open label="Add a customer"><Form to={{ path: '/partner/prospects', done: 'Added' }} submit="Add customer"><ProspectFields products={products} team={team} /></Form></Open>
      <Open label="Bring a list"><Form to={{ path: '/partner/prospects/import', done: 'List added. Businesses you already had were skipped.' }} submit="Add list"><Field label="Spreadsheet saved as CSV" hint="First line: name, country (two letters), then website, industry, size, city, requirement, notes" wide><SheetInput columns={COLUMNS} /></Field></Form></Open></div>
    {bought.length > 0 && <section><h2>Customers who bought through you</h2><Table cols={['Customer', 'How they are doing', { label: 'Active orders', num: true }, 'Renews', 'Next check-in']} empty="" keys={bought.map((c) => c.id)} rows={bought.map((c) => [<><Link href={`/partner/accounts/${c.id}`}>{c.name}</Link><small>{countryName(c.country)}{c.since && `, since ${day(c.since)}`}</small></>, <><Health of={c} />{c.reasons.length > 0 && <small>{c.reasons.join(', ')}</small>}</>, c.active, c.renews_at ? day(c.renews_at) : '', c.next_check_in ? day(c.next_check_in) : ''])} /></section>}
    <section><h2>Your links</h2><p>{many(links.filter((l: Row) => l.state === 'active').length, 'active link')}. <Link href="/partner/links">Manage links and referral codes</Link></p></section></>
}
