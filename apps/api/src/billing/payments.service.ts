import { gateway } from './gateways.ts'
import type { Row, Tx } from '@app/db'
import { addDays, calculateCommission, formatMoney, type Share, splitCommission, splitPayment, splitRefund, type Trigger, withCampaignRate } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { readPolicy } from '../catalogue/policy.ts'
import { type Actor, Clock, closeTask, Db, HOUSE, must, openTask, queueEmail, recordEvent, RuleError, setting, notify } from '../shared/core.ts'
import { credit, debit, type Entry, post } from './ledger.ts'

export interface IncomingPayment { provider: string; providerRef: string; invoiceId: string; amountMinor: bigint; currency: string; feeMinor: bigint }
type Outcome = 'applied' | 'already_recorded' | 'held_as_credit'

@Injectable()
export class PaymentsService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  /** Records money received and divides it. Safe to call any number of times for the same payment. */
  async receive(p: IncomingPayment, actor: Actor | 'customer'): Promise<Outcome> {
    const now = this.clock.now()
    return this.db.system(async (tx) => {
      // Locking the invoice makes simultaneous notifications wait for each other.
      const inv = await must(tx.row(
        `SELECT i.*, o.entity_id, o.opportunity_id, o.delivered_at, o.ref AS order_ref, f.supplier_org_id, so.status AS supplier_status, so.country AS supplier_country
         FROM core.invoices i JOIN core.orders o ON o.id = i.order_id JOIN core.supplier_offers f ON f.id = i.offer_id JOIN core.organizations so ON so.id = f.supplier_org_id
         WHERE i.id = $1 FOR UPDATE OF i`, [p.invoiceId]), 'Invoice')
      if (await tx.row(`SELECT 1 FROM core.payments WHERE provider = $1 AND provider_ref = $2`, [p.provider, p.providerRef])) return 'already_recorded'
      if (p.currency !== inv.currency) throw new RuleError(`Payment is in ${p.currency} but the invoice is in ${inv.currency}`)
      if (p.feeMinor > p.amountMinor) throw new RuleError('The gateway fee cannot exceed the payment')
      const applies = inv.status === 'open'
      if (applies && p.amountMinor !== inv.total_minor) throw new RuleError(`The payment must match the invoice total of ${formatMoney(inv.total_minor, inv.currency)}`)

      const payment = await must(tx.row(`INSERT INTO core.payments (invoice_id, provider, provider_ref, amount_minor, fee_minor, applied, received_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [inv.id, p.provider, p.providerRef, p.amountMinor, p.feeMinor, applies, now]), 'Payment')
      const book = { entityId: inv.entity_id, currency: inv.currency, sourceId: payment.id, at: now }
      const fees = [debit('gateway_fees', p.feeMinor), credit('cash', p.feeMinor)]

      if (!applies) {
        await post(tx, { ...book, kind: 'unapplied_payment' }, [debit('cash', p.amountMinor), credit('customer_credit', p.amountMinor), ...fees])
        await openTask(tx, { key: `credit:${payment.id}`, kind: 'customer_credit', title: `${formatMoney(p.amountMinor, inv.currency)} received for ${inv.ref}, which is ${inv.status.replace('_', ' ')}. Return or reuse it.`, opportunityId: inv.opportunity_id, dueAt: addDays(now, 1) })
        await recordEvent(tx, actor, { type: 'payment.unapplied', subject: ['payment', payment.id], opportunityId: inv.opportunity_id, summary: `Extra payment received for ${inv.ref}` })
        return 'held_as_credit'
      }

      const earnings = await this.commissionFor(tx, inv)
      const split = splitPayment({ baseMinor: inv.base_minor, taxMinor: inv.tax_minor, supplierMinor: inv.supplier_minor, partnerMinor: earnings.map((e) => e.amountMinor) })
      await tx.rows(`UPDATE core.invoices SET status = 'paid', paid_at = $2 WHERE id = $1`, [inv.id, now])
      await closeTask(tx, `unpaid:${inv.id}`)

      const status = inv.delivered_at ? 'approved' : 'pending'
      const releaseAfter = addDays(now, await setting(tx, 'refund_hold_days'))
      const owe = (kind: 'supplier' | 'commission', orgId: string, active: boolean, key: string, amount: bigint, explanation: string, entitlementId: string | null) => tx.rows(
        `INSERT INTO core.payables (kind, org_id, entity_id, currency, order_id, invoice_id, payment_id, entitlement_id, component_key, base_minor, amount_minor, explanation, release_after, status, hold_reason, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [kind, orgId, inv.entity_id, inv.currency, inv.order_id, inv.id, payment.id, entitlementId, key, inv.base_minor, amount, explanation, releaseAfter, active ? status : 'on_hold', active ? null : 'Account suspended', now])
      if (split.supplierMinor > 0n) await owe('supplier', inv.supplier_org_id, inv.supplier_status === 'active', 'supplier', split.supplierMinor, 'Purchase price', null)
      for (const e of earnings) await owe('commission', e.orgId, e.active, e.key, e.amountMinor, e.explanation, e.entitlementId)

      await post(tx, { ...book, kind: 'payment' }, [
        debit('cash', split.totalMinor), credit('tax_payable', split.taxMinor), credit('supplier_held', split.supplierMinor, inv.supplier_org_id),
        ...earnings.map((e) => credit('partner_held', e.amountMinor, e.orgId)), credit('platform_margin', split.marginMinor), ...fees,
      ])
      if (!inv.delivered_at) await openTask(tx, { key: `deliver:${inv.order_id}`, kind: 'confirm_delivery', title: `Deliver ${inv.order_ref} and confirm`, opportunityId: inv.opportunity_id, dueAt: addDays(now, 14) })
      const to = await must(tx.row(`SELECT l.contact_email, l.contact_name FROM core.opportunities d JOIN core.leads l ON l.id = d.lead_id WHERE d.id = $1`, [inv.opportunity_id]), 'Deal')
      await queueEmail(tx, { to: to.contact_email, template: 'receipt', values: { name: to.contact_name, invoice: inv.ref, amount: formatMoney(p.amountMinor, inv.currency) } })
      await recordEvent(tx, actor, { type: 'payment.received', subject: ['invoice', inv.id], opportunityId: inv.opportunity_id, visibleTo: ['partner'], summary: `Customer paid ${inv.ref}`, details: { provider: p.provider, reference: p.providerRef, ...split } })
      return 'applied'
    })
  }

  private async commissionFor(tx: Tx, inv: Row): Promise<Array<{ orgId: string; active: boolean; key: string; amountMinor: bigint; explanation: string; entitlementId: string }>> {
    const ent = await must(tx.row(
      `SELECT e.id, cp.components, op.partner_org_id, op.product_id, l.campaign_bps FROM core.entitlements e JOIN core.commission_policies cp ON cp.id = e.policy_id JOIN core.opportunities op ON op.id = e.opportunity_id JOIN core.leads l ON l.id = op.lead_id WHERE e.opportunity_id = $1`, [inv.opportunity_id]), 'Entitlement')
    // Tiers depend on running totals, so payments for one partner and product are taken in turn.
    await tx.rows(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`tier:${ent.partner_org_id}:${ent.product_id}`])
    const history: Record<string, { periods: number; earnedMinor: bigint }> = {}
    for (const h of await tx.rows(
      `SELECT component_key, count(DISTINCT payment_id) FILTER (WHERE reverses_id IS NULL)::int AS periods, sum(amount_minor)::bigint AS earned FROM core.payables WHERE entitlement_id = $1 GROUP BY component_key`, [ent.id])) {
      history[h.component_key] = { periods: h.periods, earnedMinor: h.earned }
    }
    const { collected } = await must(tx.row(
      `SELECT coalesce(sum(i.base_minor - i.refunded_minor * i.base_minor / i.total_minor), 0)::bigint AS collected
       FROM core.invoices i JOIN core.orders o ON o.id = i.order_id JOIN core.opportunities op ON op.id = o.opportunity_id
       WHERE i.paid_at IS NOT NULL AND op.partner_org_id = $1 AND op.product_id = $2 AND i.currency = $3`, [ent.partner_org_id, ent.product_id, inv.currency]), 'Total')
    const lines = calculateCommission(withCampaignRate(readPolicy(ent.components), ent.campaign_bps), { trigger: inv.trigger as Trigger, baseMinor: inv.base_minor, history, collectedBeforeMinor: collected })

    const shares = await tx.rows(`SELECT s.partner_org_id, s.role, s.share_bps, o.status FROM core.entitlement_shares s JOIN core.organizations o ON o.id = s.partner_org_id WHERE s.entitlement_id = $1 ORDER BY s.share_bps DESC, s.partner_org_id`, [ent.id])
    const list: Share[] = shares.map((s) => ({ partnerOrgId: s.partner_org_id, role: s.role, shareBps: s.share_bps }))
    return lines.flatMap((line) => splitCommission(line.amountMinor, list).map((s, i) => ({
      orgId: s.partnerOrgId, active: shares[i]!.status === 'active', key: line.key, amountMinor: s.amountMinor, entitlementId: ent.id,
      explanation: s.shareBps === 10_000 ? line.explanation : `${line.explanation} × ${s.shareBps / 100}% share`,
    // The house part of a direct sale stays with the owner.
    }))).filter((e) => e.amountMinor > 0n && e.orgId !== HOUSE)
  }

  /** Records a refund, or money the customer's bank took back, and recovers each party's part of it. A bank's chargeback fee is the platform's cost. */
  async refund(actor: Actor, invoiceId: string, amountMinor: bigint, reason: string, chargeback?: { feeMinor: bigint }): Promise<void> {
    const now = this.clock.now()
    const sendBack = await this.db.system(async (tx) => {
      const inv = await must(tx.row(`SELECT i.*, o.entity_id, o.opportunity_id FROM core.invoices i JOIN core.orders o ON o.id = i.order_id WHERE i.id = $1 FOR UPDATE OF i`, [invoiceId]), 'Invoice')
      if (inv.status !== 'paid' && inv.status !== 'part_refunded') throw new RuleError('Only a paid invoice can be refunded')
      const payment = await must(tx.row(`SELECT id, provider, provider_ref FROM core.payments WHERE invoice_id = $1 AND applied`, [invoiceId]), 'Payment')
      const originals = await tx.rows(`SELECT * FROM core.payables WHERE payment_id = $1 AND reverses_id IS NULL ORDER BY kind, id FOR UPDATE`, [payment.id])
      const partners = originals.filter((o) => o.kind === 'commission')
      const supplier = originals.find((o) => o.kind === 'supplier')
      const whole = splitPayment({ baseMinor: inv.base_minor, taxMinor: inv.tax_minor, supplierMinor: supplier?.amount_minor ?? 0n, partnerMinor: partners.map((o) => o.amount_minor) })
      let back
      try { back = splitRefund(whole, inv.refunded_minor, amountMinor) } catch (e) { throw new RuleError((e as Error).message) }
      const full = inv.refunded_minor + amountMinor === inv.total_minor

      const refund = await must(tx.row(`INSERT INTO core.refunds (payment_id, amount_minor, reason, created_by, created_at, kind, fee_minor) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [payment.id, amountMinor, reason, actor.userId, now, chargeback ? 'chargeback' : 'refund', chargeback?.feeMinor ?? 0n]), 'Refund')
      await tx.rows(`INSERT INTO core.credit_notes (invoice_id, refund_id, currency, tax_minor, total_minor, reason, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [invoiceId, refund.id, inv.currency, back.taxMinor, amountMinor, chargeback ? 'Payment reversed by the bank' : reason, now])
      const entries: Entry[] = [credit('cash', amountMinor), debit('tax_payable', back.taxMinor), debit('platform_margin', back.marginMinor), ...(chargeback ? [debit('gateway_fees', chargeback.feeMinor), credit('cash', chargeback.feeMinor)] : [])]
      const changed = new Map<string, { was: bigint; back: bigint; currency: string }>()
      for (const [i, o] of partners.entries()) {
        if (back.partnerMinor[i]! <= 0n) continue
        const before = await must(tx.row(`SELECT coalesce(sum(amount_minor), 0)::bigint AS taken FROM core.payables WHERE reverses_id = $1`, [o.id]), 'Commission')
        const sum = changed.get(o.org_id) ?? { was: 0n, back: 0n, currency: o.currency }
        changed.set(o.org_id, { was: sum.was + BigInt(o.amount_minor) + BigInt(before.taken), back: sum.back + back.partnerMinor[i]!, currency: o.currency })
      }
      for (const [original, amount] of [...(supplier ? [[supplier, back.supplierMinor] as const] : []), ...partners.map((o, i) => [o, back.partnerMinor[i]!] as const)]) {
        const leftAlready = original.status === 'processing' || original.status === 'paid'
        if (amount > 0n) {
          const side = original.kind === 'supplier' ? 'supplier' : 'partner'
          entries.push(debit(original.released ? `${side}_released` : `${side}_held`, amount, original.org_id))
          // Money already sent is recovered from the next payout. Otherwise the reversal follows the original.
          await tx.rows(
            `INSERT INTO core.payables (kind, org_id, entity_id, currency, order_id, invoice_id, payment_id, entitlement_id, component_key, base_minor, amount_minor, explanation, release_after, released, status, hold_reason, reverses_id, refund_id, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'Customer refund', $12, $13, $14, $15, $16, $17, $18)`,
            [original.kind, original.org_id, original.entity_id, original.currency, original.order_id, original.invoice_id, original.payment_id, original.entitlement_id, original.component_key, original.base_minor, -amount,
              original.release_after, original.released, leftAlready ? 'payable' : original.status, leftAlready ? null : original.hold_reason, original.id, refund.id, now])
        }
        if (full && !leftAlready) await tx.rows(`UPDATE core.payables SET status = 'reversed' WHERE (id = $1 OR reverses_id = $1) AND status NOT IN ('processing', 'paid')`, [original.id])
        if (full && original.status === 'paid') await tx.rows(`UPDATE core.payables SET status = 'clawed_back' WHERE id = $1`, [original.id])
      }
      for (const [orgId, c] of changed) await notify(tx, { orgId, action: 'money', title: `A refund changed your commission on ${inv.ref}: it was ${formatMoney(c.was, c.currency)}, it is now ${formatMoney(c.was - c.back, c.currency)}`, place: 'money', email: true, opportunityId: inv.opportunity_id })
      await post(tx, { entityId: inv.entity_id, currency: inv.currency, kind: 'refund', sourceId: refund.id, at: now }, entries)
      await tx.rows(`UPDATE core.invoices SET refunded_minor = refunded_minor + $2, status = $3 WHERE id = $1`, [invoiceId, amountMinor, full ? 'refunded' : 'part_refunded'])
      await recordEvent(tx, actor, { type: 'payment.refunded', subject: ['invoice', invoiceId], opportunityId: inv.opportunity_id, visibleTo: ['partner'], summary: chargeback ? `Payment for ${inv.ref} was reversed by the bank` : `${full ? 'Full' : 'Partial'} refund on ${inv.ref}`, details: { amountMinor, chargebackFee: chargeback?.feeMinor, reason, ...back } })
      // Money taken through a gateway goes back through it, once these records are saved.
      if (chargeback || !gateway(payment.provider)) return undefined
      await tx.rows(`INSERT INTO core.gateway_refunds (refund_id, state, at) VALUES ($1, 'sending', $2)`, [refund.id, now])
      return { provider: payment.provider as string, providerRef: payment.provider_ref as string, refundId: refund.id as string, amountMinor, currency: inv.currency as string, reason, ref: inv.ref as string, opportunityId: inv.opportunity_id as string }
    })
    if (sendBack) await this.throughGateway(sendBack)
  }

  private async throughGateway(r: { provider: string; providerRef: string; refundId: string; amountMinor: bigint; currency: string; reason: string; ref: string; opportunityId: string }): Promise<void> {
    const out = await gateway(r.provider)!.refund(r).then((x) => ({ ...x, detail: null as string | null }), (e: Error) => ({ state: 'failed' as const, ref: null, detail: e.message.slice(0, 500) }))
    await this.db.system(async (tx) => {
      await tx.rows(`UPDATE core.gateway_refunds SET state = $2, ref = $3, detail = $4, at = $5 WHERE refund_id = $1`, [r.refundId, out.state, out.ref, out.detail, this.clock.now()])
      if (out.state === 'failed') await openTask(tx, { key: `refund-send:${r.refundId}`, kind: 'customer_credit', title: `The gateway did not send back ${formatMoney(r.amountMinor, r.currency)} for ${r.ref}. Check it there, then send it by hand.`, opportunityId: r.opportunityId, dueAt: addDays(this.clock.now(), 2) })
    })
  }
}
