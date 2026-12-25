import Link from 'next/link'
import { day, Head, Status, Table, Older } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Deals({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const page = Math.max(1, Number((await searchParams).page) || 1)
  const deals = await load<Row[]>(`/desk/deals?page=${page}`)
  return <><Head title="Deals" /><Table cols={['Customer', 'Product', 'Partner', 'Supplier', 'Stage', 'Started']} empty="No deals yet. Accept a lead to open one."
    rows={deals.map((d) => [<Link key="l" href={`/desk/deals/${d.id}`}>{d.customer_name}</Link>, d.product_name, d.partner_name, d.supplier_name, <Status key="s" v={d.stage_type} label={d.workflow.find((s: Row) => s.key === d.stage_key)?.label} />, day(d.created_at)])} /><Older path="/desk/deals" page={page} count={deals.length} /></>
}
