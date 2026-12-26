import type { Tx } from '@app/db'
import { must } from '../shared/core.ts'

export type Account = 'cash' | 'tax_payable' | 'customer_credit' | 'supplier_held' | 'supplier_released' | 'partner_held' | 'partner_released' | 'platform_margin' | 'gateway_fees'
export interface Entry { account: Account; orgId?: string; amount: bigint }

export const debit = (account: Account, amount: bigint, orgId?: string): Entry => ({ account, amount, orgId })
export const credit = (account: Account, amount: bigint, orgId?: string): Entry => ({ account, amount: -amount, orgId })

/** Posts one balanced transaction. The database refuses it if the entries do not sum to zero. */
export async function post(tx: Tx, t: { entityId: string; currency: string; kind: 'payment' | 'unapplied_payment' | 'release' | 'refund' | 'payout' | 'milestone' | 'fee' | 'recovery'; sourceId: string; at: Date }, entries: Entry[]): Promise<void> {
  const used = entries.filter((e) => e.amount !== 0n)
  if (used.length === 0) return
  const { id } = await must(tx.row(`INSERT INTO core.ledger_transactions (entity_id, currency, kind, source_id, posted_at) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [t.entityId, t.currency, t.kind, t.sourceId, t.at]), 'Transaction')
  for (const e of used) await tx.rows(`INSERT INTO core.ledger_entries (transaction_id, account, org_id, amount_minor) VALUES ($1, $2, $3, $4)`, [id, e.account, e.orgId ?? null, e.amount])
}
