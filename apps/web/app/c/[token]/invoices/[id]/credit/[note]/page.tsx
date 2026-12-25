import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Print } from '@/components/form.tsx'
import { day, DealFacts, Head, Money } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

export default async function CreditNote({ params }: { params: Promise<{ token: string; id: string; note: string }> }) {
  const p = await params, token = encodeURIComponent(p.token)
  const { invoice: i, order: o, credits } = await load(`/portal/${token}/invoices/${encodeURIComponent(p.id)}`)
  const c = credits.find((x: Row) => x.id === p.note)
  if (!c) notFound()
  return <article className="paper"><p className="screen-only"><Link href={`/c/${token}/invoices/${i.id}`}>Back to the invoice</Link></p>
    <Head title={`Credit note ${c.ref}`}>For invoice {i.ref}, {o.product_name}</Head>
    <DealFacts rows={[['Issued by', o.seller_name], ['To', o.customer_name], ['Date', day(c.created_at)], ['Invoice', i.ref], ['Reason', c.reason]]} />
    <p>Amount credited: <Money v={c.total_minor} c={c.currency} />{c.tax_minor !== '0' && <>, of which tax <Money v={c.tax_minor} c={c.currency} /></>}</p>
    <Print label="Print or save as PDF" /></article>
}
