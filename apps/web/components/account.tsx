import Link from 'next/link'
import { isOpen, kindName, When } from './booking.tsx'
import { day, Empty, label, Status, Table } from './ui.tsx'
import type { Row } from '@/lib/api.ts'

export const ASKED: Record<string, string> = { support: 'Help', expansion: 'Wants more', change: 'Wants to change an order', cancel: 'Wants to cancel', renewal: 'Renewal', privacy: 'Personal data', other: 'Something else' }
export const Health = ({ of }: { of?: Row | null }) => (of?.health ? <Status v={of.health === 'good' ? 'active' : of.health === 'watch' ? 'waiting' : 'failed'} label={of.health === 'good' ? 'Doing well' : of.health === 'watch' ? 'Watch' : 'At risk'} /> : null)
export const Why = ({ of }: { of?: Row | null }) => (of?.reasons.length ? <ul className="notes">{of.reasons.map((r: string) => <li key={r}>{r}</li>)}</ul> : null)
export const every = (b: string) => (b === 'one_time' ? 'one payment' : b === 'annual' ? 'every year' : 'every month')

export function Requests({ items, base }: { items: Row[]; base: string }) {
  return items.length === 0 ? <Empty>No requests.</Empty> : <ul className="todo">{items.map((t) => <li key={t.id}><div><Link href={`${base}/${t.id}`}>{t.subject}</Link><small>{ASKED[t.kind] ?? label(t.kind)}, {t.ref}, {day(t.created_at)}</small></div><Status v={t.status} label={t.status === 'resolved' ? 'Solved' : 'Open'} /></li>)}</ul>
}
export function Meetings({ items, base }: { items: Row[]; base: string }) {
  return <Table cols={['Meeting', 'When', 'Status']} empty="No meetings yet." keys={items.map((m) => m.id)} rows={items.map((m) => [<>{m.opportunity_id ? <Link href={`${base}/${m.opportunity_id}`}>{kindName(m.kind)}</Link> : kindName(m.kind)}{(m.presenter || m.outcome) && <small>{[m.presenter && `with ${m.presenter}`, m.outcome].filter(Boolean).join('. ')}</small>}</>, <When key="w" m={m} />, <Status key="s" v={m.status} label={m.status === 'completed' ? 'Took place' : isOpen(m) ? undefined : m.status === 'cancelled' ? 'Cancelled' : 'Past'} />])} />
}
