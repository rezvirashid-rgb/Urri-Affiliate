import Link from 'next/link'
import { when } from '@/components/deal.tsx'
import { Head, Stars, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Demos() {
  const demos = await load<Row[]>('/desk/demos')
  return <><Head title="Demos">Open the deal to set a time, add the meeting link and confirm. All times are in UTC.</Head>
    <Table cols={['Demo', 'Customer', 'Partner', 'Company', 'Time', 'Status']} empty="No demos yet." rows={demos.map((d) => [<><Link href={`/desk/deals/${d.opportunity_id}`}>{d.ref}</Link><small>{d.product_name}</small></>, d.customer_name, d.partner_name, <>{d.supplier_name}{d.brand_mode === 'platform' && <small>Hidden from the partner</small>}</>, <>{when(d)}<small>{d.mode === 'online' ? 'Online' : 'In person'}</small></>, <><Status v={d.status} />{d.rating && <small><Stars v={d.rating} /></small>}</>])} /></>
}
