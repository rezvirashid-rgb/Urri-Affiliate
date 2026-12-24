import type { Tx } from '@app/db'
import { addDays, canMovePayable, dueStatus, type PayableStatus } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { PipelineService } from '../pipeline/pipeline.service.ts'
import { type Actor, Clock, Db, must, openTask, recordEvent, RuleError } from '../shared/core.ts'
import { credit, debit, post } from './ledger.ts'
import { OrdersService } from './orders.service.ts'

@Injectable()
export class PayoutsService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(OrdersService) private orders: OrdersService, @Inject(PipelineService) private pipeline: PipelineService) {}

  /** Everything that happens because time passed. Runs every minute; running it twice changes nothing. */
  async sweep(): Promise<{ invoices: number; released: number; expired: number; escalated: number } | null> {
    return this.db.system(async (tx) => {
      const { free } = await must(tx.row(`SELECT pg_try_advisory_xact_lock(hashtext('sweep')) AS free`), 'Lock')
      if (!free) return null
      return { invoices: await this.orders.billDueOrders(tx), released: await this.release(tx), expired: await this.expireLeads(tx), escalated: await this.escalate(tx) }
    })
  }

  private async release(tx: Tx): Promise<number> {
    const now = this.clock.now()
    let released = 0
    for (const y of await tx.rows(`SELECT y.*, o.delivered_at FROM core.payables y JOIN core.orders o ON o.id = y.order_id WHERE y.status IN ('pending', 'approved') FOR UPDATE OF y`)) {
      const next = dueStatus({ delivered: !!y.delivered_at, releaseAfter: y.release_after, now })
      if (next === y.status) continue
      await tx.rows(`UPDATE core.payables SET status = $2, released = $3 WHERE id = $1`, [y.id, next, next === 'payable'])
      if (next !== 'payable') continue
      const side = y.kind === 'supplier' ? 'supplier' : 'partner'
      await post(tx, { entityId: y.entity_id, currency: y.currency, kind: 'release', sourceId: y.id, at: now }, [debit(`${side}_held`, y.amount_minor, y.org_id), credit(`${side}_released`, y.amount_minor, y.org_id)])
      released++
    }
    return released
  }

  private async expireLeads(tx: Tx): Promise<number> {
    const now = this.clock.now()
    const due = await tx.rows(
      `SELECT l.id, l.ref, l.partner_org_id, o.id AS deal_id FROM core.leads l LEFT JOIN core.opportunities o ON o.lead_id = l.id
       WHERE l.status IN ('submitted', 'info_requested', 'accepted') AND l.protected_until < $1 AND coalesce(o.stage_type, 'open') NOT IN ('won', 'lost') FOR UPDATE OF l`, [now])
    for (const l of due) {
      await tx.rows(`UPDATE core.leads SET status = 'expired' WHERE id = $1`, [l.id])
      if (l.deal_id) {
        const deal = await must(tx.row(`SELECT * FROM core.opportunities WHERE id = $1 FOR UPDATE`, [l.deal_id]), 'Deal')
        await this.pipeline.setStage(tx, 'system', deal, { key: 'lost', label: 'Lost', type: 'lost' }, { reason: 'Protection period ended without activity' })
      }
      await recordEvent(tx, 'system', { type: 'lead.expired', subject: ['lead', l.id], partnerOrgId: l.partner_org_id, opportunityId: l.deal_id, visibleTo: ['partner'], summary: `Protection ended for ${l.ref}` })
    }
    return due.length
  }

  /** Overdue work goes to the platform desk, and unpaid renewals are checked for customers buying direct. */
  private async escalate(tx: Tx): Promise<number> {
    const now = this.clock.now()
    const late = await tx.rows(`UPDATE core.tasks SET escalated_at = $1 WHERE status = 'open' AND due_at < $1 AND escalated_at IS NULL AND org_id IS NOT NULL RETURNING id, title, lead_id, opportunity_id`, [now])
    for (const t of late) await openTask(tx, { key: `late:${t.id}`, kind: 'overdue_task', title: `Overdue: ${t.title}`, leadId: t.lead_id, opportunityId: t.opportunity_id, dueAt: addDays(now, 1) })
    const unpaid = await tx.rows(
      `SELECT i.id, i.ref, o.opportunity_id FROM core.invoices i JOIN core.orders o ON o.id = i.order_id
       WHERE i.status = 'open' AND i.due_at < $1 AND i.period_no > 1 AND NOT EXISTS (SELECT 1 FROM core.tasks t WHERE t.dedupe_key = 'unpaid:' || i.id)`, [now])
    for (const i of unpaid) await openTask(tx, { key: `unpaid:${i.id}`, kind: 'bypass_check', title: `Renewal ${i.ref} is unpaid. Check the customer is not buying directly.`, opportunityId: i.opportunity_id, dueAt: addDays(now, 3) })
    return late.length + unpaid.length
  }

  /** Puts a payable on hold, or lets it continue. Refund rows move with the amount they reverse. */
  async setHold(actor: Actor, payableId: string, status: 'on_hold' | 'disputed' | 'resume', reason: string): Promise<void> {
    await this.db.system(async (tx) => {
      const y = await must(tx.row(`SELECT y.*, o.delivered_at, o.opportunity_id FROM core.payables y JOIN core.orders o ON o.id = y.order_id WHERE y.id = $1 FOR UPDATE OF y`, [payableId]), 'Payable')
      if (y.reverses_id) throw new RuleError('Change the original amount instead')
      if (status === 'resume' && y.status !== 'on_hold' && y.status !== 'disputed') throw new RuleError('This amount is not on hold')
      const next: PayableStatus = status !== 'resume' ? status : y.released ? 'payable' : y.delivered_at ? 'approved' : 'pending'
      if (!canMovePayable(y.status, next)) throw new RuleError(`An amount that is ${y.status.replace('_', ' ')} cannot be changed`)
      await tx.rows(`UPDATE core.payables SET status = $2, hold_reason = $3 WHERE (id = $1 OR reverses_id = $1) AND status = $4`, [payableId, next, status === 'resume' ? null : reason, y.status])
      await recordEvent(tx, actor, { type: 'payable.status_changed', subject: ['payable', payableId], opportunityId: y.opportunity_id, summary: `Payable moved to ${next.replace('_', ' ')}`, details: { from: y.status, to: next, reason } })
    })
  }

  /** Groups everything payable into one payout per organization, entity and currency. Debts from refunds reduce it. */
  async createBatch(actor: Actor): Promise<{ created: number; carriedForward: number }> {
    return this.db.system(async (tx) => {
      const due = await tx.rows(
        `SELECT y.id, y.org_id, y.entity_id, y.currency, y.amount_minor FROM core.payables y JOIN core.organizations o ON o.id = y.org_id WHERE y.status = 'payable' AND o.status = 'active' ORDER BY y.id FOR UPDATE OF y`)
      const groups = Map.groupBy(due, (y) => `${y.org_id}|${y.entity_id}|${y.currency}`)
      let created = 0, carriedForward = 0
      for (const rows of groups.values()) {
        const total = rows.reduce((sum, y) => sum + (y.amount_minor as bigint), 0n)
        if (total <= 0n) { carriedForward++; continue }
        const { org_id, entity_id, currency } = rows[0]!
        const p = await must(tx.row(`INSERT INTO core.payouts (entity_id, org_id, currency, amount_minor, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id, ref`, [entity_id, org_id, currency, total, this.clock.now()]), 'Payout')
        await tx.rows(`UPDATE core.payables SET status = 'processing', payout_id = $1 WHERE id = ANY ($2)`, [p.id, rows.map((y) => y.id)])
        await recordEvent(tx, actor, { type: 'payout.created', subject: ['payout', p.id], summary: `Payout ${p.ref} created`, details: { orgId: org_id, total, currency, items: rows.length } })
        created++
      }
      return { created, carriedForward }
    })
  }

  async settle(actor: Actor, payoutId: string, result: { status: 'paid'; bankReference: string } | { status: 'failed'; note: string }): Promise<void> {
    await this.db.system(async (tx) => {
      const p = await must(tx.row(`SELECT p.*, o.kind FROM core.payouts p JOIN core.organizations o ON o.id = p.org_id WHERE p.id = $1 FOR UPDATE OF p`, [payoutId]), 'Payout')
      if (p.status !== 'processing') throw new RuleError(`This payout is already ${p.status}`)
      const now = this.clock.now()
      if (result.status === 'paid') {
        await tx.rows(`UPDATE core.payouts SET status = 'paid', bank_reference = $2, paid_at = $3 WHERE id = $1`, [payoutId, result.bankReference, now])
        await tx.rows(`UPDATE core.payables SET status = 'paid' WHERE payout_id = $1 AND status = 'processing'`, [payoutId])
        await post(tx, { entityId: p.entity_id, currency: p.currency, kind: 'payout', sourceId: payoutId, at: now }, [debit(p.kind === 'supplier' ? 'supplier_released' : 'partner_released', p.amount_minor, p.org_id), credit('cash', p.amount_minor)])
      } else {
        await tx.rows(`UPDATE core.payouts SET status = 'failed', note = $2 WHERE id = $1`, [payoutId, result.note])
        await tx.rows(`UPDATE core.payables SET status = 'payable', payout_id = NULL WHERE payout_id = $1`, [payoutId])
      }
      await recordEvent(tx, actor, { type: `payout.${result.status}`, subject: ['payout', payoutId], summary: `Payout ${p.ref} ${result.status}`, details: { ...result } })
    })
  }
}
