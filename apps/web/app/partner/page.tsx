import Link from 'next/link'
import { Head, Timeline, Todo, Totals, many } from '@/components/ui.tsx'
import { load, me } from '@/lib/api.ts'

export default async function Today() {
  const [{ tasks, counts, earnings, events }, user] = await Promise.all([load('/partner/home'), me().then((u) => u!)])
  return <>
    <Head title="Today">{counts.products === 0 && user.can.includes('catalogue') ? <>Start by <Link href="/partner/products">choosing a product to sell</Link>.</> : `${many(counts.active_deals, 'active deal')}, ${counts.won_deals} won, ${many(counts.open_leads, 'lead', ' being checked')}`}</Head>
    <div className="split">
      <div><section><h2>To do</h2><Todo tasks={tasks} base="/account/tasks" hrefOf={(t) => (t.opportunity_id ? `/partner/deals/${t.opportunity_id}` : t.kind === 'add_payout_account' ? '/partner/account' : t.prospect_id ? `/partner/customers/${t.prospect_id}` : '/partner/leads')} /></section>
        {user.can.includes('money') && <section><h2>Your money</h2><Totals rows={earnings} /></section>}</div>
      <div><section><h2>What happened</h2><Timeline events={events} /></section></div>
    </div>
  </>
}
