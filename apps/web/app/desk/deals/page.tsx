import Link from 'next/link'
import { day, Empty, Head, Status, Table, Older } from '@/components/ui.tsx'
import { active, Filters, nothing } from '@/components/filters.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Deals({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const params = await searchParams, page = Math.max(1, Number(params.page) || 1)
  const choices = [{ name: 'status', label: 'State', options: [['open', 'Open'], ['won', 'Won'], ['lost', 'Lost']] as Array<[string, string]> }], on = active(params, choices)
  const deals = await load<Row[]>(`/desk/deals?${new URLSearchParams({ ...on, page: String(page) })}`)
  return <><Head title="Deals" /><Filters path="/desk/deals" on={on} choices={choices} search="Customer, number, product or partner" />{deals.length > 0 && <Table cols={['Customer', 'Product', 'Partner', 'Supplier', 'Stage', 'Started']} empty=""
    rows={deals.map((d) => [<Link key="l" href={`/desk/deals/${d.id}`}>{d.customer_name}</Link>, d.product_name, d.partner_name, d.supplier_name, <Status key="s" v={d.stage_type} label={d.workflow.find((s: Row) => s.key === d.stage_key)?.label} />, day(d.created_at)])} />}{deals.length === 0 && <Empty>{nothing(on, '/desk/deals', 'No deals yet. Accept a lead to open one.')}</Empty>}<Older path="/desk/deals" page={page} count={deals.length} keep={on} /></>
}
