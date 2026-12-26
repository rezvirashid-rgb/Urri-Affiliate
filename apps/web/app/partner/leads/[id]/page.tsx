import Link from 'next/link'
import { notFound } from 'next/navigation'
import { DealFacts, Head, moment, Status } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const SOURCE: Record<string, string> = { link: 'A referral link', code: 'A referral code the customer typed', registered: 'Registered by the partner' }
/** Who a referral belongs to, as recorded when it was made. It is never edited; a correction is added below it. */
export default async function Attribution({ params }: { params: Promise<{ id: string }> }) {
  const id = encodeURIComponent((await params).id)
  const [records, history] = await Promise.all([load<Row[]>(`/partner/attributions/${id}`), load<Row[]>(`/partner/leads/${id}/history`)])
  const first = records[0]
  if (!first) notFound()
  return <><Head crumbs={[['Leads', '/partner/leads']]} title={`Referral ${first.lead_ref}`}>{first.customer_name}. <Link href="/partner/leads">Back to leads</Link></Head>
    <section><h2>History</h2><ol className="notes">{history.map((h) => <li key={`${h.at}${h.summary}`}><small>{moment(h.at)}</small> {h.summary}</li>)}</ol></section>
    {records.map((a, i) => <section key={a.id}><h2>{i === 0 ? 'Attribution record' : 'Correction'}</h2>{a.reason && <p>{a.reason}</p>}
      <DealFacts rows={[['Referral', a.lead_ref], ['Product', `${a.product_name} (${a.product_code})`], ['Campaign', a.campaign ?? 'None'], ['Referral partner', `${a.partner_name} (${a.partner_ref})`], ['Member', a.member_name ?? 'The organization'], ['Team', a.team_name ?? 'None'],
        ['Link or code', a.link_name ? `${a.link_name}${a.channel ? `, ${a.channel}` : ''}` : a.code ?? 'None'], ['Referred', moment(a.referred_at)], ['Customer', a.customer_name], ['Source', SOURCE[a.came_by]], ['Commission terms', `Version ${a.terms_version}`], ['State now', <Status key="s" v={a.conversion} />]]} /></section>)}
    <p><small>If you think this is wrong, open a support request from Messages or your lead list.</small></p></>
}
