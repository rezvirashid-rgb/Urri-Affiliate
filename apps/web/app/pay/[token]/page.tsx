import type { Metadata } from 'next'
import { Bangla } from '@/components/bangla.tsx'
import { Form } from '@/components/form.tsx'
import { Language } from '@/components/language.tsx'
import { lang } from '@/lib/i18n.ts'
import { PayResult, PayWays, type Way } from '@/components/pay.tsx'
import { DealFacts, day, Head, Money, Status, Table } from '@/components/ui.tsx'
import { load, PLATFORM, type Row } from '@/lib/api.ts'

export const metadata: Metadata = { robots: { index: false }, referrer: 'no-referrer' }
export default async function Pay({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ payment?: string }> }) {
  const { token } = await params
  const { order, invoices, testPayments, ways } = await load<{ order: Row; invoices: Row[]; testPayments: boolean; ways: Way[] }>(`/pay/${encodeURIComponent(token)}`)
  return (
    <div className="front">
      <div className="cover slim"><header><strong className="brand">{PLATFORM}</strong></header></div>
      <main className="inside">
        <Language />{(await lang()) === 'bn' && <Bangla />}
        <Head title={order.product_name}>{`Order ${order.ref} for ${order.customer_name}`}</Head>
        <DealFacts rows={[['Sold by', order.seller_name], ['Made by', order.brand_name], ['Your advisor', order.partner_name], ['Quantity', String(order.quantity)], ['Delivery', order.delivered_at ? `Confirmed on ${day(order.delivered_at)}` : 'In progress']]} />
        <PayResult result={(await searchParams).payment} />
        <section><h2>Invoices</h2>
          {testPayments && <p className="notice">Test mode. No real money moves on this page.</p>}
          <Table cols={['Invoice', 'Due', 'Status', { label: 'Before tax', num: true }, { label: 'Tax', num: true }, { label: 'Total', num: true }, 'Payment']} empty="No invoices yet."
            keys={invoices.map((x: Row) => x.id)} rows={invoices.map((i) => [i.ref, day(i.due_at), <Status key="s" v={i.status} />, <Money key="b" v={i.base_minor} c={i.currency} />, <Money key="t" v={i.tax_minor} c={i.currency} />, <Money key="m" v={i.total_minor} c={i.currency} />,
              i.status !== 'open' ? (i.paid_at ? `Received ${day(i.paid_at)}` : '') : ways.length ? <PayWays key="w" ways={ways} path={`/pay/${encodeURIComponent(token)}/invoices/${i.id}`} back={`/pay/${encodeURIComponent(token)}`} /> : testPayments ? <Form key="f" to={{ path: `/pay/${encodeURIComponent(token)}/invoices/${i.id}`, done: 'Paid' }} submit="Pay now" /> : 'By bank transfer'])} />
        </section>
        <p>Questions about this order? Contact {order.partner_name} or {PLATFORM}.</p>
      </main>
    </div>
  )
}
