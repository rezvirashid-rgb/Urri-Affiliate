import Link from 'next/link'
import { Sums } from '@/components/deal.tsx'
import { Field, Form, Open, Print } from '@/components/form.tsx'
import { amountOf, billing, day, DealFacts, Head, Status } from '@/components/ui.tsx'
import { placeOf } from '@/components/portal.tsx'
import { load } from '@/lib/api.ts'

export default async function Quote({ params }: { params: Promise<{ token: string; id: string }> }) {
  const p = await params, token = encodeURIComponent(p.token), path = `/portal/${token}/quotes/${encodeURIComponent(p.id)}`
  const q = await load(path), open = q.status === 'sent' || q.status === 'viewed'
  const repeats = q.recurring_base_minor !== '0' && q.billing !== 'one_time'
  return <article className="paper"><p className="screen-only"><Link href={placeOf(token)}>All orders and quotes</Link></p>
    <Head title={`Quote ${q.ref}`}>{q.product_name} for {q.customer_name}</Head>
    <DealFacts rows={[['Status', <Status key="s" v={q.status} label={open ? 'Waiting for your answer' : undefined} />], ['Sent', day(q.sent_at)], ['Valid until', day(q.valid_until)], ['Made by', q.brand_name], ['Version', q.version]]} />
    <Sums d={q} />
    {repeats && <p>After the first payment you pay {amountOf(q.recurring_base_minor, q.currency)} {billing(q.billing)} before tax, until you cancel.</p>}
    <section><h2>What is included</h2><p className="pre">{q.scope}</p></section><section><h2>Terms</h2><p className="pre">{q.terms}</p></section>
    {q.accepted_at && <div className="sealed"><p>Accepted by {q.accepted_name}, {q.accepted_title}, on {day(q.accepted_at)}.</p><p><small>Record of the accepted terms: <code>{q.accepted_hash.slice(0, 16)}</code></small></p><p className="screen-only"><Link href={placeOf(token)}>See your order and first invoice</Link></p></div>}
    {open && <section className="screen-only"><h2>Your answer</h2><Form to={{ path: `${path}/accept`, done: 'Accepted. Your order has started.' }} submit="Accept quote"><Field label="Your full name"><input name="name" autoComplete="name" required /></Field><Field label="Your role"><input name="title" autoComplete="organization-title" required /></Field>
      <label className="check wide"><input type="checkbox" name="agree:bool" required /><span>I may decide this for {q.customer_name}, and I accept this quote and its terms.</span></label></Form>
      <Open label="Decline"><Form to={{ path: `${path}/decline`, done: 'We passed on your answer' }} submit="Decline quote" danger><Field label="What would need to change?" wide><textarea name="reason" rows={2} required /></Field></Form></Open></section>}
    <Print label="Print or save as PDF" /></article>
}
