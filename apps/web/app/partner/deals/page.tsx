import Link from 'next/link'
import { day, Empty, Head, Status, Table } from '@/components/ui.tsx'
import { active, Filters, matches, nothing } from '@/components/filters.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Deals({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const [params, all] = await Promise.all([searchParams, load<Row[]>('/partner/deals')])
  const choices = [{ name: 'status', label: 'State', options: [['open', 'Open'], ['won', 'Won'], ['lost', 'Lost']] as Array<[string, string]> }], on = active(params, choices)
  const deals = all.filter((d) => matches(on.q, d.customer_name, d.ref, d.product_name) && (!on.status || d.stage_type === on.status))
  return <><Head title="Deals" />
    {all.length > 0 && <Filters path="/partner/deals" on={on} choices={choices} search="Customer or product" />}
    {all.length > 0 && deals.length === 0 ? <Empty>{nothing(on, '/partner/deals', '')}</Empty> :     <Table cols={['Customer', 'Product', 'Stage', 'Lead score', 'Your share', 'Last activity', 'Started']} empty="No deals yet. A deal opens when a lead is accepted."
      rows={deals.map((d) => [<Link key="l" href={`/partner/deals/${d.id}`}>{d.customer_name}</Link>, d.product_name, <Status key="s" v={d.stage_type} label={d.workflow.find((s: Row) => s.key === d.stage_key)?.label} />, d.score ?? '', d.my_share_bps === null ? '' : `${d.my_share_bps / 100}%`, day(d.last_activity_at), day(d.created_at)])} />}</>
}
