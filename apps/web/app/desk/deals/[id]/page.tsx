import { Signing } from '@/components/signing.tsx'
import Link from 'next/link'
import { DealTasks, Demos, Files, Private, Quotes } from '@/components/deal.tsx'
import { Field, Form, Open } from '@/components/form.tsx'
import { Activities, countryName, day, DealFacts, Head, Money, Orders, StageForms, Status, Steps, Table, Terms, Thread, Timeline, Track, Summary } from '@/components/ui.tsx'
import { forDesk } from '@/components/talk.ts'
import { load, type Row } from '@/lib/api.ts'

export default async function Deal({ params }: { params: Promise<{ id: string }> }) {
  const [{ deal: d, shares, partners, events, messages, activities, orders, invoices, payables, demos, quotes, files, steps, comments, tasks, milestones, offer, options }, { products }, { team }] = await Promise.all([load(`/desk/deals/${(await params).id}`), load('/desk/products'), load('/desk/home')])
  const base = `/desk/deals/${d.id}`
  const quantity = <><Field label="Quantity"><input name="quantity:int" type="number" min={1} defaultValue={1} required /></Field><Field label="Tax rate, %" hint="Added on top of the price"><input name="taxBps:percent" inputMode="decimal" defaultValue="0" required /></Field></>
  const extra = products.filter((p: Row) => p.status === 'published')
  const closed = d.stage_type === 'won' || d.stage_type === 'lost'
  const talk = (kind: string) => messages.filter((m: Row) => m.kind === kind).map(forDesk)
  return <>
    <Head crumbs={[['Deals', '/desk/deals']]} title={d.customer_name}>{`${d.product_name}, ${d.ref}. Sold by ${d.direct ? 'your own team' : d.partner_name}, bought from ${d.supplier_name}.`}</Head><p><Link href={`/desk/customers/${d.customer_id}`}>Everything about {d.customer_name}</Link></p>
    <Summary items={[['Stage', <Status key="s" v={d.stage_type} label={d.workflow.find((s: Row) => s.key === d.stage_key)?.label} />], ['Expected value', d.expected_value_minor && <Money v={d.expected_value_minor} c={d.currency} />],
      ['Referral protected until', d.protected_until && day(d.protected_until)], ['Next', tasks[0] ? tasks[0].title : closed ? null : 'Nothing planned']]} />
    <Track workflow={d.workflow} at={d.stage_key} />
    {!closed && <div><Open label="Confirm the win"><Form to={{ path: `${base}/win`, done: 'Won. The order and first invoice are ready.' }} submit="Create order">{quantity}</Form></Open><StageForms base={base} deal={d} exception /></div>}
    <div className="split">
      <div>
        <section><h2>Orders</h2><Orders orders={orders}>{(o) => <><div className="moves">
          <Form to={{ path: `/desk/orders/${o.id}/link`, done: 'New link created. Any older link has stopped working.' }} submit="Create customer link" quiet />
          {!o.delivered_at && o.status === 'active' && <Open label="Confirm delivery"><Form to={{ path: `/desk/orders/${o.id}/delivered`, done: 'Delivery confirmed' }} submit="Confirm delivery"><Field label="Note" wide><input name="note" /></Field></Form></Open>}
          {o.status === 'active' && <Open label="Cancel order"><Form to={{ path: `/desk/orders/${o.id}/cancel` }} submit="Cancel order" danger><Field label="Reason" wide><input name="reason" required /></Field></Form></Open>}</div>
        <Steps steps={steps.filter((s: Row) => s.order_id === o.id).map((s: Row) => ({ ...s, yours: true }))} base="/work/steps" /></>}</Orders>
          {d.stage_type === 'won' && <Open label="Add another order"><Form to={{ path: `${base}/orders`, done: 'Order added' }} submit="Create order"><Field label="Product"><select name="productId">{extra.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Type"><select name="kind"><option value="upsell">More of the same product</option><option value="cross_sell">A different product</option></select></Field>{quantity}</Form></Open>}</section>
        <section><h2>Invoices</h2><Table cols={['Invoice', 'Due', 'Status', { label: 'Total', num: true }, 'Action']} empty="No invoices yet." keys={invoices.map((x: Row) => x.id)} rows={invoices.map((i: Row) => [<>{i.ref}<small>{i.order_ref}</small></>, day(i.due_at), <Status key="s" v={i.status} />, <><Money v={i.total_minor} c={i.currency} />{i.refunded_minor !== '0' && <small>Refunded <Money v={i.refunded_minor} c={i.currency} /></small>}</>,
          i.status === 'open' ? <Open key="p" label="Record payment"><Form to={{ path: `/desk/invoices/${i.id}/payment`, done: 'Payment recorded' }} submit="Record payment"><Field label={`Amount received in ${i.currency}`}><input name="amount" required /></Field><Field label="Bank reference"><input name="bankReference" required /></Field><Field label="Bank fee"><input name="fee" /></Field></Form></Open>
            : i.status === 'paid' || i.status === 'part_refunded' ? <Open key="r" label="Refund or chargeback"><Form to={{ path: `/desk/invoices/${i.id}/refund`, done: 'Refund recorded' }} submit="Refund" danger><Field label={`Amount in ${i.currency}, with tax`}><input name="amount" required /></Field><Field label="Reason"><input name="reason" required /></Field></Form>
              <Form to={{ path: `/desk/invoices/${i.id}/chargeback`, done: 'Chargeback recorded' }} submit="Record chargeback" danger><Field label="Amount the bank took back"><input name="amount" required /></Field><Field label="Bank fee"><input name="fee" /></Field><Field label="Reason"><input name="reason" required /></Field></Form></Open> : ''])} /></section>
        <section><h2>Who gets paid</h2><Table cols={['Receiver', 'Invoice', 'Status', { label: 'Amount', num: true }, 'Action']} empty="Splits appear here when the customer pays." keys={payables.map((x: Row) => x.id)} rows={payables.map((y: Row) => [<><strong>{y.org_name}</strong><small>{y.kind === 'supplier' ? 'Supplier' : y.explanation}</small></>, y.invoice_ref, <><Status v={y.status} />{y.hold_reason && <small>{y.hold_reason}</small>}</>, <Money key="m" v={y.amount_minor} c={y.currency} />,
          ['pending', 'approved', 'payable'].includes(y.status) ? <Open key="h" label="Hold"><Form to={{ path: `/desk/payables/${y.id}/hold` }} submit="Hold payment"><Field label="Type"><select name="status"><option value="on_hold">On hold</option><option value="disputed">Disputed</option></select></Field><Field label="Reason"><input name="reason" required /></Field></Form></Open>
            : ['on_hold', 'disputed'].includes(y.status) ? <Open key="h" label="Resume"><Form to={{ path: `/desk/payables/${y.id}/hold` }} submit="Resume payment"><input type="hidden" name="status" value="resume" /><Field label="Reason"><input name="reason" required /></Field></Form></Open> : ''])} /></section>
        <Demos deal={d} demos={demos} side="platform" act />
        <Quotes deal={d} quotes={quotes} side="platform" act offer={offer} options={options} />
        <Files deal={d} files={files} side="platform" act />
        <Signing deal={d.id} {...await load<{ ready: boolean; requests: Row[] }>(`/work/deals/${d.id}/signatures`)} />
        <Thread title="With the customer" field="Message to the customer" to="customer" path={`${base}/messages`} hint={d.direct ? 'The customer also gets it by email.' : 'The customer and the partner read this. The customer also gets it by email.'} messages={talk('customer')} />
        {(!d.direct || talk('team').length > 0) && <Thread title="With the partner" field="Message to the partner" to="team" path={`${base}/messages`} hint="The customer never sees this." messages={talk('team')} />}
        <Activities items={activities} base={base} empty="Log your calls and meetings here." />
      </div>
      <div>
        <section><h2>Customer</h2><DealFacts rows={[['Contact', d.contact_name], ['Email', d.contact_email], ['Phone', d.contact_phone], ['Country', countryName(d.country)], ['Needs', d.requirement], ['Protected until', d.direct ? null : day(d.protected_until)]]} /></section>
        <section><h2>Commission for this customer</h2>{d.direct && <p>You sell this yourself, so no commission is paid. A partner who helps can get a part of the terms below.</p>}<Terms components={d.components} currency={d.currency} /><p><small>Version {d.policy_version}, fixed when the lead was registered.</small></p>
          {!d.direct && d.components.filter((c: Row) => c.kind === 'milestone').map((c: Row) => { const paid = milestones.find((m: Row) => m.component_key === c.key); return <div key={c.key}>{paid ? <p><Status v={paid.status} /> Payment for the {c.stage} step</p> : <Form to={{ path: `${base}/milestones`, done: 'Step payment confirmed' }} submit={`Confirm the payment for the ${c.stage} step`} quiet><input type="hidden" name="key" value={c.key} /></Form>}</div> })}
          <DealFacts rows={shares.map((s: Row) => [s.name, `${s.share_bps / 100}%, ${s.role}`])} />
          {!closed && <Open label="Change who shares it"><Form to={{ method: 'PUT', path: `${base}/shares`, done: 'Shares saved' }} submit="Save shares">
            {[0, 1, 2].map((n) => <fieldset className="field wide" key={n}><legend>Partner {n + 1}</legend><div className="form"><select aria-label={`Partner ${n + 1}`} name={`shares.${n}.partnerOrgId`} defaultValue={shares[n]?.partner_org_id ?? ''} required={n === 0}><option value="">Nobody</option>{partners.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select><input aria-label={`Role of partner ${n + 1}`} name={`shares.${n}.role`} placeholder="Role" defaultValue={shares[n]?.role} /><input aria-label={`Share of partner ${n + 1} in percent`} name={`shares.${n}.shareBps:percent`} placeholder="Share, %" defaultValue={shares[n] ? shares[n].share_bps / 100 : ''} /></div></fieldset>)}
            <Field label="Reason" wide><input name="reason" required /></Field></Form></Open>}</section>
        <DealTasks tasks={tasks} team={team} dealId={d.id} side="platform" base="/desk" />
        <Private comments={comments} path={`${base}/comments`} act />
        <section><h2>History</h2><Timeline events={events.map((e: Row) => ({ ...e, actor: e.actor_org ? `${e.actor}, ${e.actor_org}` : e.actor }))} /></section>
      </div>
    </div>
  </>
}
