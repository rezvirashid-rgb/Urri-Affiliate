import Link from 'next/link'
import { day, Head, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Deals() {
  const deals = await load<Row[]>('/partner/deals')
  return <><Head title="Deals" />
    <Table cols={['Customer', 'Product', 'Stage', 'Your share', 'Started']} empty="No deals yet. A deal opens when a lead is accepted."
      rows={deals.map((d) => [<Link key="l" href={`/partner/deals/${d.id}`}>{d.customer_name}</Link>, d.product_name, <Status key="s" v={d.stage_type} label={d.workflow.find((s: Row) => s.key === d.stage_key)?.label} />, d.my_share_bps === null ? '' : `${d.my_share_bps / 100}%`, day(d.created_at)])} /></>
}
