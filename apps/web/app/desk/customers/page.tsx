import Link from 'next/link'
import { Health } from '@/components/account.tsx'
import { countryName, day, Head, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const SHOW: Array<[string, string]> = [['', 'All'], ['buying', 'With active orders'], ['care', 'Need attention'], ['free', 'Nobody looks after them']]
export default async function Customers({ searchParams }: { searchParams: Promise<{ q?: string; show?: string }> }) {
  const [{ q = '', show = '' }, { customers, registered }] = await Promise.all([searchParams, load('/desk/customers')]), find = q.trim().toLowerCase()
  const rows = customers.filter((c: Row) => (!find || c.name.toLowerCase().includes(find)) && (show === 'buying' ? c.active > 0 : show === 'care' ? c.health && c.health !== 'good' : show === 'free' ? c.active > 0 && !c.manager : true))
  return <><Head title="Customers">Every company that asked, talks with you or bought, through partners or directly.</Head>
    <form className="filters"><label>Search<input type="search" name="q" defaultValue={q} /></label><label>Show<select name="show" defaultValue={show}>{SHOW.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label><button className="button quiet">Show</button></form>
    <Table cols={['Customer', 'Sold by', { label: 'Active orders', num: true }, 'How they are doing', 'Looked after by', 'Next']} empty="No customers here." keys={rows.map((c: Row) => c.id)} rows={rows.map((c: Row) => [
      <><Link href={`/desk/customers/${c.id}`}>{c.name}</Link><small>{countryName(c.country)}{c.orders === 0 && (c.deals > 0 ? ', deal running' : ', asked')}</small></>, c.sold_by.join(', '), c.active, <><Health of={c} />{c.reasons.length > 0 && <small>{c.reasons.join(', ')}</small>}</>, c.manager ?? (c.active > 0 ? 'Nobody yet' : ''),
      <>{c.renews_at && <span>Renews {day(c.renews_at)}</span>}{c.next_check_in && <small>Check-in {day(c.next_check_in)}</small>}</>])} />
    <section><h2>Registered, nothing asked yet</h2><Table cols={['Company', 'Contact', 'Saved products', 'Came through', 'Since']} empty="Nobody is waiting here." keys={registered.map((r: Row) => r.id)} rows={registered.map((r: Row) => [<><strong>{r.name}</strong><small>{countryName(r.country)}</small></>,
      <>{r.contact_name}<small>{r.contact_email}</small>{!r.confirmed && <Status v="waiting" label="Email not confirmed" />}</>, r.saved?.join(', ') ?? 'None', r.partner_name ?? 'Directly', day(r.created_at)])} /></section></>
}
