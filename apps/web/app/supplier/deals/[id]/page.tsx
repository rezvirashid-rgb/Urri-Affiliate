import { Field, Form } from '@/components/form.tsx'
import { Activities, countryName, DealFacts, Head, Orders, StageForms, Thread, Timeline, Track } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

export default async function Deal({ params }: { params: Promise<{ id: string }> }) {
  const { deal: d, events, messages, activities, orders } = await load(`/supplier/deals/${(await params).id}`)
  const base = `/supplier/deals/${d.id}`
  return <>
    <Head title={d.customer_name}>{`${d.product_name}, ${d.ref}`}</Head>
    <Track workflow={d.workflow} at={d.stage_key} />
    {d.sales_control === 'partner_led' ? <p>The partner moves this deal forward. Use the conversation to help.</p> : <StageForms base={base} deal={d} />}
    <div className="split">
      <div>
        <section><h2>Orders</h2><Orders orders={orders}>{(o) => o.delivered_at || o.status !== 'active' ? null : o.customer_paid ?
          <Form to={{ path: `/supplier/orders/${o.id}/delivered`, done: 'Delivery confirmed' }} submit="Confirm delivery"><Field label="Delivery note" wide><input name="note" /></Field></Form> : <small>Wait for the first payment before you start work.</small>}</Orders></section>
        <Thread messages={messages} base={base} hint={d.brand_mode === 'platform' ? 'The partner sees you as "Product Specialist". Do not mention your company, phone, email or website.' : 'Phone numbers, emails and links are held for a check.'} />
        <Activities items={activities} base={base} />
      </div>
      <div>
        <section><h2>Customer</h2><DealFacts rows={[['Country', countryName(d.country)], ['Needs', d.requirement]]} />
          <Form to={{ path: `${base}/contact` }} submit="Show contact details" quiet /><p><small>Each view is recorded.</small></p></section>
        <section><h2>Partner</h2><DealFacts rows={[['Name', d.partner_name], ['Country', countryName(d.partner_country)], ['Knows', d.partner_industries?.join(', ')], ['Contact', d.partner_contact_name], ['Email', d.partner_contact_email]]} /></section>
        <section><h2>History</h2><Timeline events={events} /></section>
      </div>
    </div>
  </>
}
