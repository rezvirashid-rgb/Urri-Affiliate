import { DealTasks, Demos, Files, People, Private, Quotes } from '@/components/deal.tsx'
import { Field, Form } from '@/components/form.tsx'
import { Activities, countryName, day, DealFacts, Head, Orders, StageForms, Stars, Steps, Thread, Timeline, Track } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Deal({ params }: { params: Promise<{ id: string }> }) {
  const [x, user] = await Promise.all([load(`/supplier/deals/${(await params).id}`), me()])
  const { deal: d, events, messages, activities, orders, steps, demos, quotes, files, comments, tasks, team, offer } = x
  const base = `/supplier/deals/${d.id}`, act = user!.can.includes('deals'), deliver = user!.can.includes('delivery')
  return <>
    <Head title={d.customer_name}>{`${d.product_name}, ${d.ref}`}</Head>
    <Track workflow={d.workflow} at={d.stage_key} />
    {d.sales_control === 'partner_led' ? <p>The partner moves this deal forward. Use the conversation to help.</p> : act && <StageForms base={base} deal={d} />}
    <div className="split">
      <div>
        <section><h2>Orders</h2><Orders orders={orders}>{(o) => <>
          {o.delivered_at || o.status !== 'active' ? null : !o.customer_paid ? <small>Wait for the first payment before you start work.</small> : deliver &&
            <Form to={{ path: `/supplier/orders/${o.id}/delivered`, done: 'Delivery confirmed' }} submit="Confirm delivery"><Field label="Delivery note" wide><input name="note" /></Field></Form>}
          <Steps steps={steps.filter((s: Row) => s.order_id === o.id)} base="/work/steps" />{o.stars && <p>Customer rating: <Stars v={o.stars} /></p>}</>}</Orders></section>
        <Demos deal={d} demos={demos} side="supplier" act={act} team={team} />
        <Quotes deal={d} quotes={quotes} side="supplier" act={act} offer={offer} />
        <Thread messages={messages} base={base} hint={d.brand_mode === 'platform' ? 'The partner sees you as "Product Specialist". Do not mention your company, phone, email or website.' : 'Phone numbers, emails and links are held for a check.'} />
        <Files deal={d} files={files} side="supplier" act={act} />
        <Activities items={activities} base={base} />
      </div>
      <div>
        <section><h2>Customer</h2><DealFacts rows={[['Country', countryName(d.country)], ['Industry', d.industry], ['Needs', d.requirement], ['Likely to close', day(d.expected_close)], ['Lead score', d.score === null ? null : `${d.score} of 100`]]} />
          {act && <><Form to={{ path: `${base}/contact` }} submit="Show contact details" quiet /><p><small>Each view is recorded.</small></p></>}</section>
        <section><h2>Partner</h2><DealFacts rows={[['Name', d.partner_name], ['Country', countryName(d.partner_country)], ['Knows', d.partner_industries?.join(', ')], ['Contact', d.partner_contact_name], ['Email', d.partner_contact_email]]} /></section>
        <section><h2>Your people</h2><DealFacts rows={[['Sales', d.rep ?? 'Not chosen'], ['Technical', d.tech ?? 'Not chosen']]} />{act && <People deal={d} team={team} side="supplier" />}</section>
        <DealTasks tasks={tasks} team={team} dealId={d.id} side="supplier" base="/supplier" />
        <Private comments={comments} path={`/account/deals/${d.id}/comments`} act={act} />
        <section><h2>History</h2><Timeline events={events} /></section>
      </div>
    </div>
  </>
}
