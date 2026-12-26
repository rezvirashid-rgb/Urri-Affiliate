import Link from 'next/link'
import { Sums } from '@/components/deal.tsx'
import { Form, Print } from '@/components/form.tsx'
import { day, DealFacts, Head, Money, Status } from '@/components/ui.tsx'
import { PayResult, PayWays } from '@/components/pay.tsx'
import { placeOf } from '@/components/portal.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function Invoice({ params, searchParams }: { params: Promise<{ token: string; id: string }>; searchParams: Promise<{ payment?: string }> }) {
  const p = await params, token = encodeURIComponent(p.token), path = `/portal/${token}/invoices/${encodeURIComponent(p.id)}`
  const { invoice: i, order: o, testPayments, credits, ways } = await load(path)
  return <article className="paper"><p className="screen-only"><Link href={placeOf(token)}>All orders and invoices</Link></p>
    <Head title={`Invoice ${i.ref}`}>{o.product_name} for {o.customer_name}</Head>
    <DealFacts rows={[['Sold by', o.seller_name], ['Order', o.ref], ['Period', o.billing === 'one_time' ? null : `Payment ${i.period_no}`], ['Date', day(i.created_at)], ['Due', day(i.due_at)], ['Status', <Status key="s" v={i.status} />], ['Paid on', day(i.paid_at)]]} />
    <Sums d={i} />{i.refunded_minor !== '0' && <p>Refunded <Money v={i.refunded_minor} c={i.currency} /></p>}
    {credits?.length > 0 && <p className="screen-only">Credit notes: {credits.map((c: Row) => <Link key={c.id} href={`/c/${token}/invoices/${i.id}/credit/${c.id}`}>{c.ref} </Link>)}</p>}
    <PayResult result={(await searchParams).payment} />
    {i.status === 'open' && (ways?.length ? <section className="screen-only"><h2>Pay online</h2><PayWays ways={ways} path={`${path}/pay`} back={`/c/${token}/invoices/${encodeURIComponent(p.id)}`} /></section> : testPayments ? <section className="screen-only"><p className="notice">Test mode. No real money moves on this page.</p><Form to={{ path: `${path}/pay`, done: 'Paid' }} submit="Pay now" /></section> : <p>Please pay by bank transfer to {o.seller_name} and write {i.ref} as the reference.</p>)}
    <Print label="Print or save as PDF" /></article>
}
