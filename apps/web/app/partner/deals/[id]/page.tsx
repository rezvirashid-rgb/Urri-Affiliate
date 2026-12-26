import { Assistant, DealTasks, Demos, Files, People, Private, Quotes, Reach } from '@/components/deal.tsx'
import { Activities, amountOf, countryName, day, DealFacts, Head, Money, Orders, StageForms, Stars, Status, Table, Terms, Thread, Timeline, Track, Steps, Summary } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Deal({ params }: { params: Promise<{ id: string }> }) {
  const [x, user, assistant] = await Promise.all([load(`/partner/deals/${(await params).id}`), me(), load('/partner/assistant')])
  const { deal: d, events, messages, activities, orders, earnings, demos, quotes, files, comments, consents, tasks, team, offer, options, slots, entitlement: e, steps } = x
  const base = `/partner/deals/${d.id}`, act = user!.can.includes('deals')
  return <>
    <Head crumbs={[['Deals', '/partner/deals']]} title={d.customer_name}>{`${d.product_name}, ${d.ref}`}</Head>
    <Summary items={[['Stage', <Status key="s" v={d.stage_type} label={d.workflow.find((s: Row) => s.key === d.stage_key)?.label} />], ['Your share', d.my_share_bps !== null && `${d.my_share_bps / 100}%`],
      ['Expected value', d.expected_value_minor && <Money v={d.expected_value_minor} c={d.currency} />], ['Next', tasks[0]?.title]]} />
    <Track workflow={d.workflow} at={d.stage_key} />
    {d.sales_control === 'supplier_led' ? <p>Our team moves this deal forward. Use the conversation to help.</p> : act && <StageForms base={base} deal={d} />}
    <div className="split">
      <div>
        <Demos deal={d} demos={demos} side="partner" act={act} slots={slots} />
        <Quotes deal={d} quotes={quotes} side="partner" act={act} offer={offer && { ...offer, pricing_model: 'share' }} options={options} />
        {d.mine && <Thread title="With the customer" field="Message to the customer" to="customer" path={act ? `${base}/messages` : undefined} hint="Sent by email as well. Our team can read and join." messages={messages.filter((m: Row) => m.kind === 'customer')} />}
        <Thread title="With our team" field="Message to our team" to="team" path={act ? `${base}/messages` : undefined} hint="The customer never sees this." messages={messages.filter((m: Row) => m.kind === 'team')} />
        <Files deal={d} files={files} side="partner" act={act} />
        <section><h2>Your earnings on this deal</h2><Table cols={['Invoice', 'Why', 'Status', { label: 'Amount', num: true }]} empty="Your share appears here when the customer pays." rows={earnings.map((y: Row) => [y.invoice_ref, y.explanation, <Status key="s" v={y.status} />, <Money key="m" v={y.amount_minor} c={y.currency} />])} />
          {e && <><p>You keep the right to these payments from this customer, under the terms fixed on {day(e.created_at)}.</p><Terms components={e.components} currency={e.currency} /></>}</section>
        <Activities items={activities} base={base} />
        <Assistant enabled={assistant.enabled && act} dealId={d.id} productId={d.product_id} />
      </div>
      <div>
        <section><h2>Customer</h2><DealFacts rows={[['Contact', d.contact_name], ['Email', d.contact_email], ['Phone', d.contact_phone], ['Country', countryName(d.country)], ['Industry', d.industry], ['Needs', d.requirement], ['Expected', d.expected_value_minor && amountOf(d.expected_value_minor, d.currency)], ['Likely to close', day(d.expected_close)], ['Lead score', `${d.score} of 100`], ['Made by', d.brand_name], ['Your share', d.my_share_bps === null ? null : `${d.my_share_bps / 100}% of the partner commission`], ['Salesperson', d.partner_owner], ['Protected until', day(d.protected_until)]]} />
          <Reach email={d.contact_email} phone={d.contact_phone} consents={consents} />{act && <People deal={d} team={team} />}</section>
        <DealTasks tasks={tasks} team={team} dealId={d.id} side="partner" base="/partner" />
        {steps.length > 0 && <section><h2>Delivery timeline</h2><Steps steps={steps} base="" others="by the company or the customer" /></section>}
        <section><h2>Orders</h2><Orders orders={orders}>{(o) => <p>{o.steps > 0 && `${o.steps_done} of ${o.steps} setup steps done. `}{o.renews_at && `Renews ${day(o.renews_at)}. `}<Stars v={o.stars} /></p>}</Orders></section>
        <Private comments={comments} path={`/account/deals/${d.id}/comments`} act={act} />
        <section><h2>History</h2><Timeline events={events} /></section>
      </div>
    </div>
  </>
}
