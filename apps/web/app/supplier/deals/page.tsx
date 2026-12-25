import Link from 'next/link'
import { countryName, day, Head, Status, Table } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Deals() {
  const deals = await load<Row[]>('/supplier/deals')
  return <><Head title="Deals" />
    <Table cols={['Customer', 'Sold as', 'Partner', 'Stage', 'Handled by', 'Last activity', 'Started']} empty="No deals yet. A deal opens when the platform accepts a lead."
      rows={deals.map((d) => [<Link key="l" href={`/supplier/deals/${d.id}`}>{d.customer_name}</Link>, d.product_name, `${d.partner_name}, ${countryName(d.partner_country)}`, <Status key="s" v={d.stage_type} label={d.workflow.find((s: Row) => s.key === d.stage_key)?.label} />, d.rep ?? '', day(d.last_activity_at), day(d.created_at)])} /></>
}
