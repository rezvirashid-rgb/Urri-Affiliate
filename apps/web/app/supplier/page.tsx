import Link from 'next/link'
import { Head, Timeline, Todo, Totals } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

export default async function Today() {
  const { tasks, counts, money, events } = await load('/supplier/home')
  return <>
    <Head title="Today">{counts.live_offers === 0 ? <>Nothing of yours is on sale yet. <Link href="/supplier/offers">Submit an offer</Link>.</> : `${counts.live_offers} offers on sale, ${counts.leads_waiting} leads to answer, ${counts.active_deals} active deals, ${counts.to_deliver} orders to deliver`}</Head>
    <Totals rows={money} />
    <div className="split"><div><section><h2>What happened</h2><Timeline events={events} /></section></div><div><section><h2>To do</h2><Todo tasks={tasks} hrefOf={(t) => (t.opportunity_id ? `/supplier/deals/${t.opportunity_id}` : '/supplier/leads')} /></section></div></div>
  </>
}
