import Link from 'next/link'
import { day, AddTask, Fold, Head, Money, Table, Todo } from '@/components/ui.tsx'
import { load, type Row } from '@/lib/api.ts'

const PLACE: Record<string, string> = { customer_credit: '/desk/money', payout_request: '/desk/money', verify_payout_account: '/desk/approvals', verify_organization: '/desk/approvals', invite_partner: '/desk/products', assign_enquiry: '/desk/enquiries', approve_quote: '/desk/quotes', overdue_ticket: '/desk/support', review_file: '/desk/support', review_message: '/desk/messages', answer_customer: '/desk/messages' }
export default async function Today() {
  const { tasks, counts: c, money, team } = await load('/desk/home')
  const queue: Array<[number, string, string]> = [
    [c.pending_orgs, 'accounts to approve', '/desk/approvals'], [c.pending_partnerships, 'partner applications', '/desk/approvals'],
    [c.open_leads, 'open leads', '/desk/leads'], [c.to_answer, 'customers to answer', '/desk/messages'], [c.held_messages, 'messages to check', '/desk/messages'], [c.active_deals, 'active deals', '/desk/deals']]
  // Late tasks are already in the to-do list below, marked in red, so they are not listed twice.
  const late: Row[] = (await load('/desk/overdue')).items.filter((i: Row) => !i.key.startsWith('task:'))
  return <><Head title="Today" />
    <ul className="queue">{queue.map(([n, label, href]) => <li key={label} className={n === 0 ? 'none' : ''}><Link href={href}><strong>{n}</strong> {n === 1 ? label.replace(/^(accounts)|(applications|leads|deals)$|^customers|^messages/, (w) => w.slice(0, -1)) : label}</Link></li>)}</ul>
    {late.length > 0 && <section><h2>Overdue</h2><Fold items={late} first={8} draw={(part) => <ul className="todo">{part.map((i: Row) => <li key={i.key}><div><Link href={i.path}>{i.title}</Link><small className="late">{i.what}, was due {day(i.due)}</small></div></li>)}</ul>} /></section>}
    <section><h2>To do</h2><Todo tasks={tasks} base="/desk/tasks" hrefOf={(t) => (t.kind === 'check_in' ? `/desk/customers/${t.dedupe_key.split(':')[1]}` : t.kind === 'answer_customer' || t.dedupe_key.startsWith('message:') ? (t.kind === 'answer_customer' ? `/desk/messages/${t.dedupe_key.split(':')[1]}` : '/desk/messages') : t.dedupe_key.startsWith('post:') ? `/desk/community/${t.dedupe_key.slice(5)}` : t.dedupe_key.startsWith('ticket-message:') ? '/desk/support' : t.account_org_id ? `/desk/${t.account_kind === 'supplier' ? 'suppliers' : 'organizations'}/${t.account_org_id}` : t.opportunity_id ? `/desk/deals/${t.opportunity_id}` : PLACE[t.kind] ?? '/desk/leads')} /><AddTask path="/desk/tasks" team={team} /></section>
    <section><h2>Money held</h2><Balances rows={money} /></section></>
}
function Balances({ rows }: { rows: Row[] }) {
  return <Table cols={['Entity', { label: 'Cash', num: true }, { label: 'Owed to suppliers', num: true }, { label: 'Owed to partners', num: true }, { label: 'Tax to pay', num: true }, { label: 'Our margin', num: true }]} empty="No payments received yet."
    rows={rows.map((b) => [b.entity_name, ...['cash', 'owed_suppliers', 'owed_partners', 'tax', 'margin'].map((k) => <Money key={k} v={b[k]} c={b.currency} />)])} />
}
