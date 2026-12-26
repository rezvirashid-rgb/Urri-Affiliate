import Link from 'next/link'
import { notFound } from 'next/navigation'
import { day, DealFacts, Head, Money } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Receipt({ params }: { params: Promise<{ id: string }> }) {
  const [{ withdrawals }, { id }, user] = await Promise.all([load('/partner/earnings'), params, me()])
  const w = withdrawals.find((x: Row) => x.id === id && x.state === 'completed')
  if (!w) notFound()
  const tax = BigInt(w.tax_minor ?? 0)
  return <><Head crumbs={[['Earnings', '/partner/earnings']]} title={`Receipt ${w.payout_ref}`}><Link href="/partner/earnings">Back to earnings</Link></Head>
    <section><DealFacts rows={[['Paid to', user!.orgName], ['Account', `${w.institution} ${w.hint}`], ['Requested', day(w.created_at)], ['Paid', day(w.paid_at)], ['Bank reference', w.bank_reference],
      ['Amount', <Money key="a" v={w.amount_minor} c={w.currency} />], ['Tax kept back', <Money key="t" v={String(tax)} c={w.currency} />], ['Sent to you', <Money key="n" v={String(BigInt(w.amount_minor) - tax)} c={w.currency} />]]} />
      <p><small>Print this page or save it as a PDF from your browser.</small></p></section></>
}
