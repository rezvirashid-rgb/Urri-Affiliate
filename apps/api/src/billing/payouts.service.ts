import type { Tx } from '@app/db'
import { addDays, addMonths, canMovePayable, dueStatus, formatMoney, type PayableStatus, percentOf, type Share, splitCommission } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { readPolicy } from '../catalogue/policy.ts'
import { entityFor } from '../leads/leads.service.ts'
import { PipelineService } from '../pipeline/pipeline.service.ts'
import { type Actor, Clock, closeTask, Db, HOUSE, must, notify, openTask, recordEvent, RuleError, setting } from '../shared/core.ts'
import { credit, debit, post } from './ledger.ts'

@Injectable()
export class PayoutsService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(PipelineService) private pipeline: PipelineService) {}

  /** Lets go of money whose conditions are met: delivered, and past the refund period. */
  async release(tx: Tx): Promise<number> {
    const now = this.clock.now()
    let released = 0
    const ready = new Map<string, number>()
    for (const y of await tx.rows(`SELECT y.*, o.delivered_at FROM core.payables y LEFT JOIN core.orders o ON o.id = y.order_id WHERE y.status IN ('pending', 'approved') FOR UPDATE OF y`)) {
      const next = dueStatus({ delivered: y.kind === 'milestone' || !!y.delivered_at, releaseAfter: y.release_after, now })
      if (next === y.status) continue
      await tx.rows(`UPDATE core.payables SET status = $2, released = $3 WHERE id = $1`, [y.id, next, next === 'payable'])
      if (next !== 'payable') continue
      const side = y.kind === 'supplier' ? 'supplier' : 'partner'
      await post(tx, { entityId: y.entity_id, currency: y.currency, kind: 'release', sourceId: y.id, at: now }, [debit(`${side}_held`, y.amount_minor, y.org_id), credit(`${side}_released`, y.amount_minor, y.org_id)])
      released++
      if (y.kind !== 'supplier') ready.set(y.org_id, (ready.get(y.org_id) ?? 0) + 1)
    }
    for (const [orgId, n] of ready) await notify(tx, { orgId, action: 'money', category: 'earnings', place: 'money', title: n === 1 ? 'A commission is ready to be paid' : `${n} commissions are ready to be paid` })
    return released
  }

  async expireLeads(tx: Tx): Promise<number> {
    const now = this.clock.now()
    const due = await tx.rows(
      `SELECT l.id, l.ref, l.partner_org_id, o.id AS deal_id FROM core.leads l LEFT JOIN core.opportunities o ON o.lead_id = l.id
       WHERE l.partner_org_id <> core.house() AND l.status IN ('submitted', 'info_requested', 'accepted') AND l.protected_until < $1 AND coalesce(o.stage_type, 'open') NOT IN ('won', 'lost') FOR UPDATE OF l`, [now])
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
  async escalate(tx: Tx): Promise<number> {
    const now = this.clock.now()
    const late = await tx.rows(`UPDATE core.tasks SET escalated_at = $1 WHERE status = 'open' AND due_at < $1 AND escalated_at IS NULL AND org_id IS NOT NULL AND kind NOT IN ('manual', 'follow_up', 'renewal') RETURNING id, title, lead_id, opportunity_id`, [now])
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
      const y = await must(tx.row(`SELECT y.*, o.delivered_at, coalesce(o.opportunity_id, y.opportunity_id) AS deal_id FROM core.payables y LEFT JOIN core.orders o ON o.id = y.order_id WHERE y.id = $1 FOR UPDATE OF y`, [payableId]), 'Payable')
      if (y.kind === 'fee') throw new RuleError('A plan fee cannot be put on hold')
      if (y.reverses_id) throw new RuleError('Change the original amount instead')
      if (status === 'resume' && y.status !== 'on_hold' && y.status !== 'disputed') throw new RuleError('This amount is not on hold')
      const next: PayableStatus = status !== 'resume' ? status : y.released ? 'payable' : y.delivered_at || y.kind === 'milestone' ? 'approved' : 'pending'
      if (!canMovePayable(y.status, next)) throw new RuleError(`An amount that is ${y.status.replace('_', ' ')} cannot be changed`)
      await tx.rows(`UPDATE core.payables SET status = $2, hold_reason = $3 WHERE (id = $1 OR reverses_id = $1) AND status = $4`, [payableId, next, status === 'resume' ? null : reason, y.status])
      if (y.kind !== 'supplier') await notify(tx, { orgId: y.org_id, action: 'money', category: 'earnings', place: 'money', title: status === 'resume' ? 'A held commission continues' : `A commission is ${next.replace('_', ' ')}: ${reason}`, email: true })
      await recordEvent(tx, actor, { type: 'payable.status_changed', subject: ['payable', payableId], opportunityId: y.deal_id, summary: `Payable moved to ${next.replace('_', ' ')}`, details: { from: y.status, to: next, reason } })
    })
  }

  /**
   * Groups everything payable into one payout per organization, entity and currency. Debts from refunds reduce it.
   * Amounts below the minimum, organizations without a confirmed account, and those who asked to be paid on request wait.
   */
  async createBatch(actor: Actor): Promise<{ created: number; carriedForward: number }> {
    return this.db.system(async (tx) => {
      const needsAccount = await setting(tx, 'payout_needs_account')
      const due = await tx.rows(
        `SELECT y.id, y.org_id, y.entity_id, y.currency, y.amount_minor, o.withholding_bps, o.kind, o.name, a.id AS account_id, coalesce(r.min_payout_minor, 0)::bigint AS min,
                o.payout_schedule = 'on_request' AND q.id IS NULL AS waits, q.id AS request_id, q.account_id AS chosen_id
         FROM core.payables y JOIN core.organizations o ON o.id = y.org_id LEFT JOIN core.payout_requests q ON q.org_id = o.id AND q.status = 'open' AND coalesce(q.currency, y.currency) = y.currency
         LEFT JOIN core.payout_accounts a ON a.org_id = o.id AND a.status = 'verified' AND (a.id = q.account_id OR (q.account_id IS NULL AND a.is_default)) LEFT JOIN core.currency_rules r ON r.currency = y.currency
         WHERE y.status = 'payable' AND o.status = 'active' AND NOT core.documents_lapsed(o.id, $1::date) AND NOT core.under_review(o.id) ORDER BY y.id FOR UPDATE OF y`, [this.clock.now()])
      const groups = Map.groupBy(due, (y) => `${y.org_id}|${y.entity_id}|${y.currency}`)
      let created = 0, carriedForward = 0
      for (const rows of groups.values()) {
        const total = rows.reduce((sum, y) => sum + (y.amount_minor as bigint), 0n)
        const { org_id, entity_id, currency, withholding_bps, account_id, min, waits, kind, name, request_id } = rows[0]!
        if (total <= 0n || total < min || waits || (needsAccount && !account_id)) {
          carriedForward++
          if (total > 0n && !waits && needsAccount && !account_id) await openTask(tx, { key: `add-account:${org_id}`, kind: 'add_payout_account', ...(kind === 'supplier' ? { title: `Add the bank account of ${name}` } : { title: 'Add a payout account so we can pay you', orgId: org_id }), dueAt: addDays(this.clock.now(), 14) })
          continue
        }
        const p = await must(tx.row(`INSERT INTO core.payouts (entity_id, org_id, currency, amount_minor, tax_minor, created_by, account_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, ref`,
          [entity_id, org_id, currency, total, percentOf(total, withholding_bps), actor.userId, account_id, this.clock.now()]), 'Payout')
        await tx.rows(`UPDATE core.payables SET status = 'processing', payout_id = $1 WHERE id = ANY ($2)`, [p.id, rows.map((y) => y.id)])
        await recordEvent(tx, actor, { type: 'payout.created', subject: ['payout', p.id], summary: `Payout ${p.ref} created`, details: { orgId: org_id, total, currency, items: rows.length } })
        if (request_id) {
          await tx.rows(`UPDATE core.payout_requests SET status = 'done', payout_id = $2 WHERE id = $1`, [request_id, p.id])
          await closeTask(tx, `payout-request:${request_id}`)
        }
        created++
      }
      return { created, carriedForward }
    })
  }

  async settle(actor: Actor, payoutId: string, result: { status: 'paid'; bankReference: string } | { status: 'failed'; note: string }): Promise<void> {
    await this.db.system(async (tx) => {
      const p = await must(tx.row(`SELECT p.*, o.kind FROM core.payouts p JOIN core.organizations o ON o.id = p.org_id WHERE p.id = $1 FOR UPDATE OF p`, [payoutId]), 'Payout')
      if (p.status !== 'processing') throw new RuleError(`This payout is already ${p.status}`)
      if (result.status === 'paid' && p.created_by === actor.userId && (await setting(tx, 'payout_two_people'))) throw new RuleError('Someone else on the team must confirm a payout you created')
      const now = this.clock.now(), net = (p.amount_minor as bigint) - (p.tax_minor as bigint)
      if (result.status === 'paid') {
        await tx.rows(`UPDATE core.payouts SET status = 'paid', bank_reference = $2, paid_at = $3 WHERE id = $1`, [payoutId, result.bankReference, now])
        await tx.rows(`UPDATE core.payables SET status = 'paid' WHERE payout_id = $1 AND status = 'processing'`, [payoutId])
        await tx.rows(`UPDATE core.payout_accounts SET failures = 0 WHERE id = $1`, [p.account_id])
        await post(tx, { entityId: p.entity_id, currency: p.currency, kind: 'payout', sourceId: payoutId, at: now }, [debit(p.kind === 'supplier' ? 'supplier_released' : 'partner_released', p.amount_minor, p.org_id), credit('cash', net), credit('tax_payable', p.tax_minor)])
      } else {
        await tx.rows(`UPDATE core.payouts SET status = 'failed', note = $2 WHERE id = $1`, [payoutId, result.note])
        await tx.rows(`UPDATE core.payables SET status = 'payable', payout_id = NULL WHERE payout_id = $1`, [payoutId])
        // An account the bank refuses twice running is not used again until it is sent in afresh.
        await tx.rows(`UPDATE core.payout_accounts SET failures = failures + 1, status = CASE WHEN failures >= 1 THEN 'blocked' ELSE status END, is_default = is_default AND failures < 1 WHERE id = $1`, [p.account_id])
      }
      await notify(tx, { orgId: p.org_id, action: 'money', place: 'money', email: true, title: result.status === 'paid' ? `${formatMoney(net, p.currency)} is on its way to you (${p.ref})` : `Payout ${p.ref} did not go through. Please check your payout account.` })
      await recordEvent(tx, actor, { type: `payout.${result.status}`, subject: ['payout', payoutId], summary: `Payout ${p.ref} ${result.status}`, details: { ...result } })
    })
  }

  /** Pays partners for a step before the sale, such as a completed demo. The money comes from the platform's own margin. */
  async confirmMilestone(actor: Actor, dealId: string, key: string): Promise<void> {
    const now = this.clock.now()
    await this.db.system(async (tx) => {
      const d = await must(tx.row(`SELECT o.id, o.ref, o.partner_org_id, o.supplier_org_id, l.country, p.currency, cp.components FROM core.opportunities o JOIN core.leads l ON l.id = o.lead_id JOIN core.commission_policies cp ON cp.id = l.policy_id JOIN core.products p ON p.id = o.product_id WHERE o.id = $1 FOR UPDATE OF o`, [dealId]), 'Deal')
      const c = readPolicy(d.components).components.find((x) => x.key === key)
      if (c?.kind !== 'milestone') throw new RuleError('These commission terms have no such step')
      const reached = c.stage === 'demo'
        ? await tx.row(`SELECT 1 FROM core.domain_events WHERE opportunity_id = $1 AND type = 'deal.stage_changed' AND details->>'toType' = 'demo' UNION ALL SELECT 1 FROM core.demos WHERE opportunity_id = $1 AND status = 'completed'`, [dealId])
        : await tx.row(`SELECT 1 FROM core.domain_events WHERE opportunity_id = $1 AND type = 'deal.stage_changed' AND details->>'toType' IN ('qualified', 'demo', 'proposal', 'negotiation', 'won')`, [dealId])
      if (!reached) throw new RuleError('The deal has not reached this step yet')
      const entity = await entityFor(tx, d.country, d.currency)
      const shares = await tx.rows(`SELECT partner_org_id, role, share_bps FROM core.opportunity_shares WHERE opportunity_id = $1 ORDER BY share_bps DESC, partner_org_id`, [dealId])
      for (const s of splitCommission(c.amountMinor, shares.map((x): Share => ({ partnerOrgId: x.partner_org_id, role: x.role, shareBps: x.share_bps })))) {
        // The house part of a direct sale is not paid to anyone.
        if (s.amountMinor === 0n || s.partnerOrgId === HOUSE) continue
        const y = await tx.row(`INSERT INTO core.payables (kind, org_id, entity_id, currency, opportunity_id, component_key, base_minor, amount_minor, explanation, release_after, status, created_at) VALUES ('milestone', $1, $2, $3, $4, $5, $6, $7, $8, $9, 'approved', $9) ON CONFLICT DO NOTHING RETURNING id`,
          [s.partnerOrgId, entity.id, d.currency, dealId, key, c.amountMinor, s.amountMinor, c.stage === 'demo' ? 'Completed demo' : 'Qualified customer', now])
        if (!y) throw new RuleError('This step has already been paid')
        await post(tx, { entityId: entity.id, currency: d.currency, kind: 'milestone', sourceId: y.id, at: now }, [debit('platform_margin', s.amountMinor), credit('partner_held', s.amountMinor, s.partnerOrgId)])
      }
      await closeTask(tx, `milestone:${dealId}:${key}`)
      await recordEvent(tx, actor, { type: 'commission.milestone', subject: ['deal', dealId], opportunityId: dealId, partnerOrgId: d.partner_org_id, visibleTo: ['partner'], summary: 'Step commission confirmed', details: { key } })
    })
  }

  /** Takes plan fees off future payouts, once for each month of the plan. */
  async chargePlans(tx: Tx): Promise<number> {
    const now = this.clock.now()
    let charged = 0
    for (const o of await tx.rows(`SELECT o.id, o.kind, o.plan_since, p.name, p.monthly_minor, p.currency, (SELECT e.id FROM core.legal_entities e WHERE p.currency = ANY (e.currencies) ORDER BY e.code LIMIT 1) AS entity_id FROM core.organizations o JOIN core.plans p ON p.id = o.plan_id WHERE p.monthly_minor > 0 AND o.plan_since <= $1 AND o.status = 'active'`, [now])) {
      const last = await tx.row(`SELECT max(component_key) AS key FROM core.payables WHERE org_id = $1 AND kind = 'fee'`, [o.id])
      for (let i = 0; ; i++) {
        const start = addMonths(o.plan_since, i)
        if (start > now) break
        const key = `plan:${start.toISOString().slice(0, 7)}`
        if (last?.key && key <= last.key) continue
        const y = await must(tx.row(`INSERT INTO core.payables (kind, org_id, entity_id, currency, component_key, base_minor, amount_minor, explanation, release_after, released, status, created_at) VALUES ('fee', $1, $2, $3, $4, $5, -$5::bigint, $6, $7, true, 'payable', $7) RETURNING id`,
          [o.id, o.entity_id, o.currency, key, o.monthly_minor, `${o.name} plan, ${start.toISOString().slice(0, 7)}`, start]), 'Fee')
        await post(tx, { entityId: o.entity_id, currency: o.currency, kind: 'fee', sourceId: y.id, at: now }, [debit(o.kind === 'supplier' ? 'supplier_released' : 'partner_released', o.monthly_minor, o.id), credit('platform_margin', o.monthly_minor)])
        charged++
      }
    }
    return charged
  }
}
