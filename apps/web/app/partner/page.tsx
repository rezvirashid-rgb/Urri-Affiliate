import Link from 'next/link'
import { Head, Timeline, Todo, Totals } from '@/components/ui.tsx'
import { load } from '@/lib/api.ts'

export default async function Today() {
  const { tasks, counts, earnings, events } = await load('/partner/home')
  return <>
    <Head title="Today">{counts.products === 0 ? <>Start by <Link href="/partner/products">choosing a product to sell</Link>.</> : `${counts.active_deals} active deals, ${counts.won_deals} won, ${counts.open_leads} leads being checked`}</Head>
    <Totals rows={earnings} />
    <div className="split"><div><section><h2>What happened</h2><Timeline events={events} /></section></div><div><section><h2>To do</h2><Todo tasks={tasks} hrefOf={(t) => (t.opportunity_id ? `/partner/deals/${t.opportunity_id}` : '/partner/leads')} /></section></div></div>
  </>
}
