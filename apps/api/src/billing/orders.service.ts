import { randomBytes } from 'node:crypto'
import type { Row, Tx } from '@app/db'
import { addDays, addMonths, invoiceTotals, supplierDue, type Trigger, type Workflow } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { termsOf } from '../catalogue/catalogue.service.ts'
import { hashToken } from '../identity/identity.service.ts'
import { entityFor } from '../leads/leads.service.ts'
import { PipelineService } from '../pipeline/pipeline.service.ts'
import { type Actor, Clock, closeTask, Db, must, NotFound, openTask, recordEvent, requireActive, RuleError } from '../shared/core.ts'

const PAYMENT_DAYS = 7

@Injectable()
export class OrdersService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(PipelineService) private pipeline: PipelineService) {}

  /** Confirms the sale: closes the deal as won, freezes the partners' entitlement and issues the first invoice. */
  async win(actor: Actor, dealId: string, input: { quantity: number; taxBps: number }): Promise<{ orderId: string; customerToken: string }> {
    return this.db.system(async (tx) => {
      const deal = await this.deal(tx, dealId)
      if (deal.stage_type === 'won' || deal.stage_type === 'lost') throw new RuleError('This deal is already closed')
      const lead = await must(tx.row(`SELECT policy_id, agreement_version, country FROM core.leads WHERE id = $1`, [deal.lead_id]), 'Lead')
      const entitlement = await must(tx.row(`INSERT INTO core.entitlements (opportunity_id, policy_id, agreement_version) VALUES ($1, $2, $3) RETURNING id`, [dealId, lead.policy_id, lead.agreement_version]), 'Entitlement')
      await tx.rows(`INSERT INTO core.entitlement_shares (entitlement_id, partner_org_id, role, share_bps) SELECT $1, partner_org_id, role, share_bps FROM core.opportunity_shares WHERE opportunity_id = $2`, [entitlement.id, dealId])
      const won = (deal.workflow as Workflow).find((s) => s.type === 'won')!
      await this.pipeline.setStage(tx, actor, deal, won, { quantity: String(input.quantity) })
      return this.createOrder(tx, actor, deal, lead.country, { ...input, productId: deal.product_id, kind: 'first_sale' })
    })
  }

  /** A later order from the same customer, paid under the partner's original entitlement. */
  async addOrder(actor: Actor, dealId: string, input: { productId: string; quantity: number; taxBps: number; kind: 'upsell' | 'cross_sell' }): Promise<{ orderId: string; customerToken: string }> {
    return this.db.system(async (tx) => {
      const deal = await this.deal(tx, dealId)
      if (deal.stage_type !== 'won') throw new RuleError('Win the deal before adding orders')
      if ((input.kind === 'upsell') !== (input.productId === deal.product_id)) throw new RuleError('An upsell is more of the same product; a cross-sell is a different product')
      const lead = await must(tx.row(`SELECT country FROM core.leads WHERE id = $1`, [deal.lead_id]), 'Lead')
      return this.createOrder(tx, actor, deal, lead.country, input)
    })
  }

  private deal(tx: Tx, dealId: string): Promise<Row> {
    return must(tx.row(`SELECT * FROM core.opportunities WHERE id = $1 FOR UPDATE`, [dealId]), 'Deal')
  }

  private async createOrder(tx: Tx, actor: Actor, deal: Row, country: string, input: { productId: string; quantity: number; taxBps: number; kind: string }): Promise<{ orderId: string; customerToken: string }> {
    const p = await must(tx.row(
      `SELECT p.currency, p.billing, pr.id AS price_id, s.offer_id FROM core.products p JOIN core.current_prices pr ON pr.product_id = p.id JOIN core.current_sources s ON s.product_id = p.id WHERE p.id = $1 AND p.status <> 'draft'`, [input.productId]), 'Product')
    const entity = await entityFor(tx, country, p.currency)
    const customerToken = randomBytes(32).toString('base64url')
    const order = await must(tx.row(
      `INSERT INTO core.orders (opportunity_id, entity_id, customer_id, product_id, offer_id, price_version_id, kind, billing, currency, quantity, tax_bps, starts_at, customer_token_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
      [deal.id, entity.id, deal.customer_id, input.productId, p.offer_id, p.price_id, input.kind, p.billing, p.currency, input.quantity, input.taxBps, this.clock.now(), hashToken(customerToken)]), 'Order')
    await recordEvent(tx, actor, { type: 'order.created', subject: ['order', order.id], opportunityId: deal.id, partnerOrgId: deal.partner_org_id, supplierOrgId: deal.supplier_org_id, visibleTo: ['partner', 'supplier'], summary: `Order ${order.ref} created`, details: { kind: input.kind, quantity: input.quantity } })
    await this.issueInvoice(tx, order, this.clock.now())
    return { orderId: order.id, customerToken }
  }

  /** Issues the next invoice. The supplier's share is fixed here, so replacing a supplier only affects later periods. */
  async issueInvoice(tx: Tx, order: Row, periodStart: Date): Promise<void> {
    const period = order.periods_billed + 1
    const trigger: Trigger = period === 1 ? order.kind : order.billing === 'annual' ? 'renewal' : 'recurring'
    const price = (await must(tx.row(`SELECT price_minor FROM core.price_versions WHERE id = $1`, [order.price_version_id]), 'Price')).price_minor as bigint
    const offer = await must(tx.row(`SELECT * FROM core.supplier_offers WHERE id = $1`, [order.offer_id]), 'Offer')
    const base = price * BigInt(order.quantity)
    const { taxMinor, totalMinor } = invoiceTotals(base, order.tax_bps)
    const invoice = await must(tx.row(
      `INSERT INTO core.invoices (order_id, period_no, trigger, offer_id, currency, base_minor, tax_minor, total_minor, supplier_minor, due_at, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id, ref`,
      [order.id, period, trigger, offer.id, order.currency, base, taxMinor, totalMinor, supplierDue(termsOf(offer), base, order.quantity), addDays(periodStart, PAYMENT_DAYS), periodStart]), 'Invoice')
    order.periods_billed = period
    await tx.rows(`UPDATE core.orders SET periods_billed = $2 WHERE id = $1`, [order.id, period])
    await recordEvent(tx, 'system', { type: 'invoice.issued', subject: ['invoice', invoice.id], opportunityId: order.opportunity_id, visibleTo: ['partner'], summary: `Invoice ${invoice.ref} issued` })
  }

  /** Issues every invoice that has fallen due since the last run. */
  async billDueOrders(tx: Tx): Promise<number> {
    const now = this.clock.now()
    let issued = 0
    for (const order of await tx.rows(`SELECT * FROM core.orders WHERE status = 'active' AND billing <> 'one_time' FOR UPDATE SKIP LOCKED`)) {
      const step = order.billing === 'annual' ? 12 : 1
      for (;;) {
        const start = addMonths(order.starts_at, order.periods_billed * step)
        if (start > now) break
        await this.issueInvoice(tx, order, start)
        issued++
      }
    }
    return issued
  }

  async confirmDelivery(actor: Actor, orderId: string, note?: string): Promise<void> {
    if (actor.kind === 'supplier' && !(await this.db.run({ as: 'supplier', orgId: actor.orgId }, (tx) => tx.row(`SELECT id FROM supplier_api.orders WHERE id = $1`, [orderId])))) throw new NotFound('Order')
    await this.db.system(async (tx) => {
      await requireActive(tx, actor)
      const order = await must(tx.row(`SELECT * FROM core.orders WHERE id = $1 FOR UPDATE`, [orderId]), 'Order')
      if (order.delivered_at) throw new RuleError('Delivery is already confirmed')
      if (order.status === 'cancelled') throw new RuleError('This order was cancelled')
      if (!(await tx.row(`SELECT 1 FROM core.invoices WHERE order_id = $1 AND status IN ('paid', 'part_refunded')`, [orderId]))) throw new RuleError('Wait for the customer’s payment before delivering')
      await tx.rows(`UPDATE core.orders SET delivered_at = $2, delivery_note = $3, status = CASE WHEN billing = 'one_time' THEN 'completed' ELSE status END WHERE id = $1`, [orderId, this.clock.now(), note ?? null])
      await closeTask(tx, `deliver:${orderId}`)
      await recordEvent(tx, actor, { type: 'order.delivered', subject: ['order', orderId], opportunityId: order.opportunity_id, visibleTo: ['partner', 'supplier'], summary: `Delivery confirmed for ${order.ref}`, details: { note } })
    })
  }

  async cancel(actor: Actor, orderId: string, reason: string): Promise<void> {
    await this.db.system(async (tx) => {
      const order = await must(tx.row(`SELECT * FROM core.orders WHERE id = $1 FOR UPDATE`, [orderId]), 'Order')
      if (order.status !== 'active') throw new RuleError('Only an active order can be cancelled')
      await tx.rows(`UPDATE core.orders SET status = 'cancelled', cancel_reason = $2 WHERE id = $1`, [orderId, reason])
      await tx.rows(`UPDATE core.invoices SET status = 'void' WHERE order_id = $1 AND status = 'open'`, [orderId])
      await closeTask(tx, `deliver:${orderId}`)
      await openTask(tx, { key: `bypass:${orderId}`, kind: 'bypass_check', title: `Contact the customer of ${order.ref}: did they move to buying directly?`, opportunityId: order.opportunity_id, dueAt: addDays(this.clock.now(), 14) })
      await recordEvent(tx, actor, { type: 'order.cancelled', subject: ['order', orderId], opportunityId: order.opportunity_id, visibleTo: ['partner', 'supplier'], summary: `Order ${order.ref} cancelled`, details: { reason } })
    })
  }

  /** Replaces the customer's payment link. The old one stops working. */
  async newCustomerLink(actor: Actor, orderId: string): Promise<{ customerToken: string }> {
    const customerToken = randomBytes(32).toString('base64url')
    await this.db.system(async (tx) => {
      const o = await must(tx.row(`UPDATE core.orders SET customer_token_hash = $2 WHERE id = $1 RETURNING opportunity_id, ref`, [orderId, hashToken(customerToken)]), 'Order')
      await recordEvent(tx, actor, { type: 'order.link_replaced', subject: ['order', orderId], opportunityId: o.opportunity_id, summary: `New customer link for ${o.ref}` })
    })
    return { customerToken }
  }
}
