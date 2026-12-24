import { Activities, DealFacts, Head, Money, Orders, StageForms, Status, Table, Thread, Timeline, Track, amountOf, day } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Deal({ params }: { params: Promise<{ id: string }> }) {
  const { deal: d, events, messages, activities, orders, earnings } = await load(`/partner/deals/${(await params).id}`)
  const base = `/partner/deals/${d.id}`
  return <>
    <Head title={d.customer_name}>{`${d.product_name}, ${d.ref}`}</Head>
    <Track workflow={d.workflow} at={d.stage_key} />
    {d.sales_control === 'supplier_led' ? <p>The product team moves this deal forward. Use the conversation to help.</p> : <StageForms base={base} deal={d} />}
    <div className="split">
      <div>
        <Thread messages={messages} base={base} hint="Keep phone numbers, emails and links out of messages. They are held for a check." />
        <section><h2>Your earnings on this deal</h2><Table cols={['Invoice', 'Why', 'Status', { label: 'Amount', num: true }]} empty="Your share appears here when the customer pays." rows={earnings.map((e: Row) => [e.invoice_ref, e.explanation, <Status key="s" v={e.status} />, <Money key="m" v={e.amount_minor} c={e.currency} />])} /></section>
        <Activities items={activities} base={base} />
      </div>
      <div>
        <section><h2>Customer</h2><DealFacts rows={[['Contact', d.contact_name], ['Email', d.contact_email], ['Phone', d.contact_phone], ['Needs', d.requirement], ['Expected', d.expected_value_minor && amountOf(d.expected_value_minor, d.currency)], ['Made by', d.brand_name], ['Your share', d.my_share_bps === null ? null : `${d.my_share_bps / 100}% of the partner commission`], ['Protected until', day(d.protected_until)]]} /></section>
        <section><h2>Orders</h2><Orders orders={orders} /></section>
        <section><h2>History</h2><Timeline events={events} /></section>
      </div>
    </div>
  </>
}
