import Link from 'next/link'
import { Lines } from '@/components/charts.tsx'
import { Field, Form, Open } from '@/components/form.tsx'
import { type Figure, Kpi, Kpis } from '@/components/kpi.tsx'
import { amountOf, day, AddTask, Choices, Empty, Fold, Head, Money, Table, Todo } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const PLACE: Record<string, string> = { customer_credit: '/desk/money', payout_request: '/desk/money', verify_payout_account: '/desk/approvals', verify_organization: '/desk/approvals', invite_partner: '/desk/products', assign_enquiry: '/desk/enquiries', approve_quote: '/desk/quotes', overdue_ticket: '/desk/support', review_file: '/desk/support', review_message: '/desk/messages', answer_customer: '/desk/messages' }
export default async function Today() {
  const { board, tasks, done, counts: c, money, team } = await load('/desk/home')
  const queue: Array<[number, string, string]> = [
    [c.pending_orgs, 'accounts to approve', '/desk/approvals'], [c.pending_partnerships, 'partner applications', '/desk/approvals'],
    [c.open_leads, 'open leads', '/desk/leads'], [c.to_answer, 'customers to answer', '/desk/messages'], [c.held_messages, 'messages to check', '/desk/messages'], [c.active_deals, 'active deals', '/desk/deals']]
  // Late tasks are already in the to-do list below, marked in red, so they are not listed twice.
  const late: Row[] = (await load('/desk/overdue')).items.filter((i: Row) => !i.key.startsWith('task:'))
  return <><Head title="Today" action={board.money && <Targets board={board} />} />
    <Board board={board} />
    <ul className="queue">{queue.map(([n, label, href]) => <li key={label} className={n === 0 ? 'none' : ''}><Link href={href}><strong>{n}</strong> {n === 1 ? label.replace(/^(accounts)|(applications|leads|deals)$|^customers|^messages/, (w) => w.slice(0, -1)) : label}</Link></li>)}</ul>
    <div className="charts">{board.money && <Trends rows={board.trend} />}
      <section><h2>Worth a look</h2>{board.insights.length === 0 ? <Empty>Nothing unusual in the figures today.</Empty> : <ul className="insights">{board.insights.map((i: Row) => <li key={i.key}><span className="tag">Calculated</span><Link href={i.href}>{i.title}</Link><small>{i.detail}</small></li>)}</ul>}</section></div>
    {late.length > 0 && <section><h2>Overdue</h2><Fold items={late} first={8} draw={(part) => <ul className="todo">{part.map((i: Row) => <li key={i.key}><div><Link href={i.path}>{i.title}</Link><small className="late">{i.what}, was due {day(i.due)}</small></div></li>)}</ul>} /></section>}
    <section><h2>To do</h2><Todo tasks={tasks} done={done} base="/desk/tasks" hrefOf={(t) => (t.kind === 'check_in' ? `/desk/customers/${t.dedupe_key.split(':')[1]}` : t.kind === 'answer_customer' || t.dedupe_key.startsWith('message:') ? (t.kind === 'answer_customer' ? `/desk/messages/${t.dedupe_key.split(':')[1]}` : '/desk/messages') : t.dedupe_key.startsWith('post:') ? `/desk/community/${t.dedupe_key.slice(5)}` : t.dedupe_key.startsWith('ticket-message:') ? '/desk/support' : t.account_org_id ? `/desk/${t.account_kind === 'supplier' ? 'suppliers' : 'organizations'}/${t.account_org_id}` : t.opportunity_id ? `/desk/deals/${t.opportunity_id}` : PLACE[t.kind] ?? '/desk/leads')} /><AddTask path="/desk/tasks" team={team} /></section>
    <section><h2>Money held</h2><Balances rows={money} /></section></>
}
function Balances({ rows }: { rows: Row[] }) {
  return <Table cols={['Entity', { label: 'Cash', num: true }, { label: 'Owed to suppliers', num: true }, { label: 'Owed to partners', num: true }, { label: 'Tax to pay', num: true }, { label: 'Our margin', num: true }]} empty="No payments received yet."
    rows={rows.map((b) => [b.entity_name, ...['cash', 'owed_suppliers', 'owed_partners', 'tax', 'margin'].map((k) => <Money key={k} v={b[k]} c={b.currency} />)])} />
}

const monthName = (m: string, year = true) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', ...(year && { year: 'numeric' }), timeZone: 'UTC' })
const amounts = (rows: Row[], currency: string) => BigInt(rows.find((r) => r.currency === currency)?.amount ?? 0)

/** This month so far, against the same days of last month and the targets. */
function Board({ board }: { board: Row }) {
  const than = 'by this day last month'
  const goal = (metric: string, currency: string, done: bigint | number): Figure['target'] => {
    const t = board.targets.find((x: Row) => x.metric === metric && x.currency === currency)
    return t && { done, of: BigInt(t.target), text: `${currency ? amountOf(done as bigint, currency) : done} of a target of ${currency ? amountOf(t.target, currency) : t.target}` }
  }
  const byCurrency = (metric: 'sales' | 'margin'): Figure[] => {
    const currencies = [...new Set([...board.current[metric], ...board.before[metric], ...board.targets.filter((t: Row) => t.metric === metric)].map((r: Row) => r.currency as string))].sort()
    return currencies.map((c) => { const now = amounts(board.current[metric], c), before = amounts(board.before[metric], c); return { key: c, value: amountOf(now, c), now, before, target: goal(metric, c, now) } })
  }
  return <Kpis>
    {board.money && <><Kpi label="Customer payments this month" href="/desk/sales" figures={byCurrency('sales')} than={than} hint="Before tax, less refunds." />
      <Kpi label="Our margin this month" href="/desk/money" figures={byCurrency('margin')} than={than} hint="What stays with the platform." /></>}
    <Kpi label="Deals won this month" href="/desk/deals" figures={[{ value: String(board.current.won), now: board.current.won, before: board.before.won, target: goal('won', '', board.current.won) }]} than={than} />
    <Kpi label="New leads this month" href="/desk/leads" figures={[{ value: String(board.current.leads), now: board.current.leads, before: board.before.leads }]} than={than} />
  </Kpis>
}

/** One trend for each currency, the last twelve months against the twelve before. */
function Trends({ rows }: { rows: Row[] }) {
  const now = new Date()
  const months = (from: number) => Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - from + i, 1)).toISOString().slice(0, 7))
  const currencies = [...new Set(rows.map((r) => r.currency as string))]
  if (currencies.length === 0) return <Lines title="Customer payments by month" rows={[]} empty="The trend starts with the first payment." format={String} />
  return <>{currencies.map((c) => {
    const of = (m: string) => amounts(rows.filter((r) => r.month === m), c)
    const past = months(23), recent = months(11), compare = past.some((m) => of(m) !== 0n)
    return <Lines key={c} title={`Customer payments by month in ${c}`} empty="The trend starts with the first payment." format={(v) => amountOf(BigInt(v), c)}
      rows={recent.map((m, i) => ({ label: monthName(m), value: of(m), ...(compare && { before: of(past[i]!) }) }))} />
  })}</>
}

function Targets({ board }: { board: Row }) {
  return <Open label="Set targets"><Form to={{ method: 'PUT', path: '/desk/targets', done: 'Target saved' }} submit="Save target">
    <p className="wide">Targets are for {monthName(board.month)}. An empty amount removes a target.</p>
    <Field label="What to measure"><select name="metric"><Choices from={[['sales', 'Customer payments'], ['margin', 'Our margin'], ['won', 'Deals won']]} /></select></Field>
    <Field label="Currency" hint="Not needed for deals won"><input name="currency" maxLength={3} placeholder="USD" /></Field>
    <Field label="Target"><input name="target" inputMode="decimal" /></Field></Form></Open>
}
