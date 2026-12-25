import Link from 'next/link'
import { Head, Timeline, Todo, Totals, many } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

export default async function Today() {
  const { tasks, counts, money, events } = await load('/supplier/home')
  return <>
    <Head title="Today">{counts.live_offers === 0 ? <>Nothing of yours is on sale yet. <Link href="/supplier/offers">Submit an offer</Link>.</> : `${many(counts.live_offers, 'offer', ' on sale')}, ${many(counts.leads_waiting, 'lead', ' to answer')}, ${many(counts.active_deals, 'active deal')}, ${many(counts.to_deliver, 'order', ' to deliver')}`}</Head>
    <Totals rows={money} />
    <div className="split"><div><section><h2>What happened</h2><Timeline events={events} /></section></div><div><section><h2>To do</h2><Todo tasks={tasks} base="/account/tasks" hrefOf={(t) => (t.opportunity_id ? `/supplier/deals/${t.opportunity_id}` : t.kind === 'add_payout_account' ? '/supplier/account' : '/supplier/leads')} /></section></div></div>
  </>
}
