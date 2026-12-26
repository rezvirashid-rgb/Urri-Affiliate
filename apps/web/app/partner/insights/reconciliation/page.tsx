import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Print } from '@/components/print.tsx'
import { RangeForm, rangeQuery } from '@/components/range.tsx'
import { Head, Money, Table } from '@/components/ui.tsx'
import { load, me, type Row } from '@/lib/api.ts'

export default async function Reconciliation({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = (await me())!, q = await searchParams, dates = rangeQuery(q)
  if (!user.can.includes('money')) redirect('/partner')
  const r = await load(`/insights/reconciliation?${dates}`), organization = user.accountType === 'organization'
  const table = (rows: Row[], cols: Array<[string, string]>, empty: string) => <Table cols={['Currency', ...cols.map(([label]) => ({ label, num: true as const }))]} empty={empty} keys={rows.map((x) => x.currency)} rows={rows.map((x) => [x.currency, ...cols.map(([, k]) => <Money key={k} v={x[k]} c={x.currency} />)])} />
  const download = (list: string, label: string) => ['csv', 'xlsx', 'pdf'].map((f) => <a key={list + f} href={`/download/insights/export/${list}?${dates}&format=${f}`}>{label} as {f === 'csv' ? 'CSV' : f === 'xlsx' ? 'Excel' : 'PDF'}</a>)
  return <><Head title="Money reconciliation">What was earned, withdrawn and passed on, and why the figures differ.</Head>
    <RangeForm from={r.from} to={r.to} />
    <section><h2>Commission from the platform</h2>{table(r.platform, [['Earned', 'earned'], ['Waiting for release', 'waiting'], ['On hold or disputed', 'held'], ['Ready to withdraw', 'available'], ['Being withdrawn', 'withdrawing'], ['Withdrawn', 'withdrawn']], 'No commission in these dates.')}
      <p><small>Earned is the sum of the other five columns. Refunded amounts are already taken off.</small></p></section>
    <section><h2>Money sent to you</h2>{table(r.payouts, [['Sent', 'sent'], ['Tax withheld', 'tax']], 'Nothing was sent in these dates.')}
      <p><small>This can differ from “Withdrawn” above: a payment is counted on the day it was sent, a commission on the day it was earned.</small></p></section>
    {organization && <section><h2>Passed on to your people</h2>{table(r.members, [['Allocated', 'allocated'], ['Not yet released', 'not_yet_released'], ['Released', 'released'], ['Recorded as paid', 'paid'], ['Still owed', 'owed']], 'No shares or payments in these dates.')}
      <p><small>A share can be paid once the platform releases the commission to you. A payment made in these dates may be for an earlier share, so “Still owed” can be negative for a short range. <Link href="/partner/shares">See each person</Link>.</small></p></section>}
    <p className="moves">{download('earnings', 'Commissions')}{download('payouts', 'Withdrawals')}{organization && <>{download('allocations', 'Allocations')}{download('member-payments', 'Member payments')}</>}<Print /></p></>
}
