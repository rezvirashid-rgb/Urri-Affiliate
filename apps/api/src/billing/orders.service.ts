import { randomBytes } from 'node:crypto'
import type { Row, Tx } from '@app/db'
import { addDays, addMonths, formatMoney, invoiceTotals, type Line, priceLines, type Trigger, type Workflow } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { termsOf } from '../catalogue/catalogue.service.ts'
import { portalLink } from '../customers/links.ts'
import { hashToken } from '../identity/identity.service.ts'
import { entityFor } from '../leads/leads.service.ts'
import { PipelineService } from '../pipeline/pipeline.service.ts'
import { type Actor, Clock, closeTask, Db, must, openTask, queueEmail, recordEvent, requireActive, RuleError, toJson, setting } from '../shared/core.ts'

const PAYMENT_DAYS = 7

interface Part { start: Date; days: number; of: number; priceId: string; orderId: string; quoteId: string | null; line?: Row | null }

@Injectable()
export class OrdersService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(PipelineService) private pipeline: PipelineService) {}

  /** Confirms the sale: closes the deal as won, freezes the partners' entitlement and issues the first invoice. */
  async win(actor: Actor, dealId: string, input: { quantity: number; taxBps: number }): Promise<{ orderId: string; customerToken: string }> {
    return this.db.system(async (tx) => this.close(tx, actor, await this.deal(tx, dealId), input))
  }

  /** The same, inside another transaction. An accepted quote sets the lines, the discount and the tax. */
  async close(tx: Tx, actor: Actor | 'customer', deal: Row, input: { quantity: number; taxBps: number; quote?: Row }): Promise<{ orderId: string; customerToken: string }> {
    if (deal.stage_type === 'won' || deal.stage_type === 'lost') throw new RuleError('This deal is already closed')
    const lead = await must(tx.row(`SELECT policy_id, agreement_version, country FROM core.leads WHERE id = $1`, [deal.lead_id]), 'Lead')
    const entitlement = await must(tx.row(`INSERT INTO core.entitlements (opportunity_id, policy_id, agreement_version) VALUES ($1, $2, $3) RETURNING id`, [deal.id, lead.policy_id, lead.agreement_version]), 'Entitlement')
    await tx.rows(`INSERT INTO core.entitlement_shares (entitlement_id, partner_org_id, role, share_bps) SELECT $1, partner_org_id, role, share_bps FROM core.opportunity_shares WHERE opportunity_id = $2`, [entitlement.id, deal.id])
    await this.pipeline.setStage(tx, actor, deal, (deal.workflow as Workflow).find((s) => s.type === 'won')!, { quantity: String(input.quantity) })
    if (!input.quote) await tx.rows(`UPDATE core.quotes SET status = 'replaced' WHERE opportunity_id = $1 AND status IN ('waiting_approval', 'approved', 'sent', 'viewed')`, [deal.id])
    return this.createOrder(tx, actor, deal, lead.country, { ...input, productId: deal.product_id, kind: 'first_sale' })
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

  private async createOrder(tx: Tx, actor: Actor | 'customer', deal: Row, country: string, input: { productId: string; quantity: number; taxBps: number; kind: string; quote?: Row; part?: Part }): Promise<{ orderId: string; customerToken: string }> {
    const p = await must(tx.row(
      `SELECT p.currency, p.billing, p.onboarding, pr.id AS price_id, s.offer_id FROM core.products p JOIN core.current_prices pr ON pr.product_id = p.id JOIN core.current_sources s ON s.product_id = p.id WHERE p.id = $1 AND p.status <> 'draft'`, [input.productId]), 'Product')
    const entity = await entityFor(tx, country, p.currency)
    const customerToken = randomBytes(32).toString('base64url')
    const order = await must(tx.row(
      `INSERT INTO core.orders (opportunity_id, entity_id, customer_id, product_id, offer_id, price_version_id, kind, billing, currency, quantity, tax_bps, starts_at, customer_token_hash, quote_id, part_days, period_days, added_to, added_line)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING *`,
      [deal.id, entity.id, deal.customer_id, input.productId, p.offer_id, input.part?.priceId ?? input.quote?.price_version_id ?? p.price_id, input.kind, p.billing, p.currency, input.quantity, input.taxBps, input.part?.start ?? this.clock.now(), hashToken(customerToken), input.part ? input.part.quoteId : input.quote?.id ?? null, input.part?.days ?? null, input.part?.of ?? null, input.part?.orderId ?? null, input.part?.line ?? null]), 'Order')
    // "Customer: Send your staff list" is the customer's step. Every other step is the company's.
    for (const [i, step] of (p.onboarding as string[]).entries()) {
      const mine = /^customer:\s*(.+)$/i.exec(step)
      await tx.rows(`INSERT INTO core.onboarding_steps (order_id, position, title, owner, due_on) VALUES ($1, $2, $3, $4, $5)`, [order.id, i, mine?.[1] ?? step, mine ? 'customer' : 'supplier', addDays(this.clock.now(), (i + 1) * await setting(tx, 'onboarding_step_days'))])
    }
    await recordEvent(tx, actor, { type: 'order.created', subject: ['order', order.id], opportunityId: deal.id, partnerOrgId: deal.partner_org_id, supplierOrgId: deal.supplier_org_id, visibleTo: ['partner'], summary: `Order ${order.ref} created`, details: { kind: input.kind, quantity: input.quantity } })
    await this.issueInvoice(tx, order, this.clock.now())
    return { orderId: order.id, customerToken }
  }

  /**
   * More users on a running subscription. They join the same billing dates, pay for the days left now,
   * and the full amount from the next period. Without `agreed`, only says what it would cost.
   */
  async moreUsers(orderId: string, quantity: number, agreed?: bigint, optionId?: string): Promise<{ currency: string; now: bigint; later: bigint; days: number; of: number; from: Date; orderId?: string }> {
    return this.db.system(async (tx) => {
      const o = await must(tx.row(`SELECT o.*, p.name, p.availability FROM core.orders o JOIN core.products p ON p.id = o.product_id WHERE o.id = $1 FOR UPDATE OF o`, [orderId]), 'Order')
      if (o.status !== 'active' || o.billing === 'one_time' || o.periods_billed < 1) throw new RuleError('Users can be added to a running subscription only')
      // A quote with one line keeps its price and discount. One with options needs the team to say what is added.
      let added = o.added_line as Row | null
      if (optionId) {
        const a = await must(tx.row(`SELECT name, unit_price_minor, unit_net_minor, recurring FROM core.product_options WHERE id = $1 AND product_id = $2 AND active`, [optionId, o.product_id]), 'Add-on')
        if (!a.recurring) throw new RuleError('Ask us about this one and we send you the price')
        added = { name: a.name, unitPriceMinor: String(a.unit_price_minor), unitNetMinor: a.unit_net_minor === null ? null : String(a.unit_net_minor) }
      }
      if (!added && o.quote_id && (await must(tx.row(`SELECT jsonb_array_length(lines) AS n FROM core.quotes WHERE id = $1`, [o.quote_id]), 'Quote')).n !== 1) throw new RuleError('This order has several items. Ask us and we send you the new price.')
      if (o.availability !== 'active') throw new RuleError('This product is not taking new users just now')
      const now = this.clock.now(), step = o.billing === 'annual' ? 12 : 1
      if (await tx.row(`SELECT 1 FROM core.invoices WHERE order_id = $1 AND status = 'open' AND due_at < $2`, [o.id, now])) throw new RuleError('Pay the invoice that is overdue first')
      // The period running today, counted from the order’s own start so month ends stay put.
      let n = 0
      while (addMonths(o.starts_at, (n + 1) * step) <= now) n++
      const start = addMonths(o.starts_at, n * step), end = addMonths(o.starts_at, (n + 1) * step), day = 86_400_000
      const of = Math.round((end.getTime() - start.getTime()) / day), days = Math.min(of, Math.max(1, Math.ceil((end.getTime() - now.getTime()) / day)))
      const offer = await must(tx.row(`SELECT f.* FROM core.current_sources s JOIN core.supplier_offers f ON f.id = s.offer_id WHERE s.product_id = $1`, [o.product_id]), 'Offer')
      if (offer.pricing_model === 'net' && added && added.unitNetMinor === null) throw new RuleError('Ask us about this one and we send you the price')
      const { lines, discountBps } = await this.linesOf(tx, { ...o, quantity, added_to: o.id, added_line: added }, offer)
      const full = priceLines({ lines, discountBps, terms: termsOf(offer), first: true }).baseMinor
      const later = priceLines({ lines, discountBps, terms: termsOf(offer), first: false }).baseMinor
      const cost = { currency: o.currency as string, now: invoiceTotals((full * BigInt(days) + BigInt(of) / 2n) / BigInt(of), o.tax_bps).totalMinor, later: invoiceTotals(later, o.tax_bps).totalMinor, days, of, from: end }
      if (agreed === undefined) return cost
      if (agreed !== cost.now) throw new RuleError('The price changed while you were deciding. Check the new amount.')
      const deal = await this.deal(tx, o.opportunity_id)
      const lead = await must(tx.row(`SELECT country FROM core.leads WHERE id = $1`, [deal.lead_id]), 'Lead')
      const made = await this.createOrder(tx, 'customer', deal, lead.country, { productId: o.product_id, quantity, taxBps: o.tax_bps, kind: 'upsell', part: { start, days, of, priceId: o.price_version_id, orderId: o.id, quoteId: added ? null : o.quote_id, line: added } })
      return { ...cost, orderId: made.orderId }
    })
  }

  /** Issues the next invoice. The supplier's share is fixed here, so replacing a supplier only affects later periods. */
  async issueInvoice(tx: Tx, order: Row, periodStart: Date): Promise<void> {
    const period = order.periods_billed + 1
    const trigger: Trigger = period === 1 ? order.kind : order.billing === 'annual' ? 'renewal' : 'recurring'
    const offer = await must(tx.row(`SELECT * FROM core.supplier_offers WHERE id = $1`, [order.offer_id]), 'Offer')
    const { lines, discountBps } = await this.linesOf(tx, order, offer)
    const first = period === 1
    const { discountMinor, baseMinor, supplierMinor } = priceLines({ lines, discountBps, terms: termsOf(offer), first })
    const { taxMinor, totalMinor } = invoiceTotals(baseMinor, order.tax_bps)
    // The copy on the invoice is for the customer, so it never carries what the company receives.
    const shown = lines.filter((l) => first || l.recurring).map((l) => ({ name: l.name, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor }))
    // Users added part-way through pay the first time only for the days left. Both sides of the price shrink alike.
    const part = first && order.part_days ? { days: order.part_days as number, of: order.period_days as number } : null
    const share = (v: bigint) => (part ? (v * BigInt(part.days) + BigInt(part.of) / 2n) / BigInt(part.of) : v)
    const due = { base: share(baseMinor), supplier: share(supplierMinor), discount: share(discountMinor) }
    const tax = part ? invoiceTotals(due.base, order.tax_bps) : { taxMinor, totalMinor }
    if (part) for (const l of shown) l.name = `${l.name} (charged for ${part.days} of ${part.of} days)`
    const invoice = await must(tx.row(
      `INSERT INTO core.invoices (order_id, period_no, trigger, offer_id, currency, base_minor, tax_minor, total_minor, supplier_minor, due_at, created_at, lines, discount_minor) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id, ref`,
      [order.id, period, trigger, offer.id, order.currency, due.base, tax.taxMinor, tax.totalMinor, due.supplier, addDays(periodStart, PAYMENT_DAYS), periodStart, toJson(shown), due.discount]), 'Invoice')
    order.periods_billed = period
    await tx.rows(`UPDATE core.orders SET periods_billed = $2 WHERE id = $1`, [order.id, period])
    await recordEvent(tx, 'system', { type: 'invoice.issued', subject: ['invoice', invoice.id], opportunityId: order.opportunity_id, visibleTo: ['partner'], summary: `Invoice ${invoice.ref} issued` })
    const to = await must(tx.row(`SELECT l.contact_email, l.contact_name, d.partner_org_id FROM core.opportunities d JOIN core.leads l ON l.id = d.lead_id WHERE d.id = $1`, [order.opportunity_id]), 'Deal')
    await queueEmail(tx, { to: to.contact_email, template: 'invoice', values: { name: to.contact_name, invoice: invoice.ref, amount: formatMoney(tax.totalMinor, order.currency), link: await portalLink(tx, order.customer_id, to.partner_org_id, this.clock.now()) } })
  }

  private async linesOf(tx: Tx, order: Row, offer: Row): Promise<{ lines: Line[]; discountBps: number }> {
    const net = offer.pricing_model === 'net' ? offer.net_price_minor as bigint : null
    // An add-on put on later is one line of its own, at the price agreed then.
    if (order.added_line) {
      const a = order.added_line
      return { discountBps: 0, lines: [{ name: a.name, quantity: order.quantity, unitPriceMinor: BigInt(a.unitPriceMinor), unitNetMinor: net === null ? null : BigInt(a.unitNetMinor), recurring: true }] }
    }
    if (order.quote_id) {
      const q = await must(tx.row(`SELECT lines, discount_bps FROM core.quotes WHERE id = $1`, [order.quote_id]), 'Quote')
      // The product line follows the company that supplies it today. Options keep the net price that was quoted.
      return { discountBps: q.discount_bps, lines: q.lines.map((l: Row) => ({ name: l.name, quantity: order.added_to ? order.quantity : l.quantity, unitPriceMinor: BigInt(l.unitPriceMinor), unitNetMinor: net === null ? null : l.optionId || l.custom ? BigInt(l.unitNetMinor ?? 0) : net, recurring: l.recurring })) }
    }
    const p = await must(tx.row(`SELECT v.price_minor, p.name FROM core.price_versions v JOIN core.products p ON p.id = v.product_id WHERE v.id = $1`, [order.price_version_id]), 'Price')
    return { discountBps: 0, lines: [{ name: p.name, quantity: order.quantity, unitPriceMinor: p.price_minor, unitNetMinor: net, recurring: order.billing !== 'one_time' }] }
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
    await this.db.system(async (tx) => {
      await requireActive(tx, actor)
      const order = await must(tx.row(`SELECT * FROM core.orders WHERE id = $1 FOR UPDATE`, [orderId]), 'Order')
      if (order.delivered_at) throw new RuleError('Delivery is already confirmed')
      if (order.status === 'cancelled') throw new RuleError('This order was cancelled')
      if (!(await tx.row(`SELECT 1 FROM core.invoices WHERE order_id = $1 AND status IN ('paid', 'part_refunded')`, [orderId]))) throw new RuleError('Wait for the customer’s payment before delivering')
      await tx.rows(`UPDATE core.orders SET delivered_at = $2, delivery_note = $3, status = CASE WHEN billing = 'one_time' THEN 'completed' ELSE status END WHERE id = $1`, [orderId, this.clock.now(), note ?? null])
      await closeTask(tx, `deliver:${orderId}`)
      await recordEvent(tx, actor, { type: 'order.delivered', subject: ['order', orderId], opportunityId: order.opportunity_id, visibleTo: ['partner'], summary: `Delivery confirmed for ${order.ref}`, details: { note } })
    })
  }

  async cancel(actor: Actor, orderId: string, reason: string): Promise<void> {
    await this.db.system(async (tx) => {
      const order = await must(tx.row(`SELECT * FROM core.orders WHERE id = $1 FOR UPDATE`, [orderId]), 'Order')
      if (order.status !== 'active') throw new RuleError('Only an active order can be cancelled')
      await tx.rows(`UPDATE core.orders SET status = 'cancelled', cancel_reason = $2 WHERE id = $1`, [orderId, reason])
      // What was already due stays owed. Only invoices for the time to come are dropped.
      await tx.rows(`UPDATE core.invoices SET status = 'void' WHERE order_id = $1 AND status = 'open' AND due_at >= $2`, [orderId, this.clock.now()])
      await closeTask(tx, `deliver:${orderId}`)
      await openTask(tx, { key: `bypass:${orderId}`, kind: 'bypass_check', title: `Contact the customer of ${order.ref}: did they move to buying directly?`, opportunityId: order.opportunity_id, dueAt: addDays(this.clock.now(), 14) })
      await recordEvent(tx, actor, { type: 'order.cancelled', subject: ['order', orderId], opportunityId: order.opportunity_id, visibleTo: ['partner'], summary: `Order ${order.ref} cancelled`, details: { reason } })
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

  async finishStep(actor: Actor | 'customer', stepId: string): Promise<void> {
    await this.db.system(async (tx) => {
      const s = await must(tx.row(`UPDATE core.onboarding_steps SET done_at = $2 WHERE id = $1 AND done_at IS NULL RETURNING order_id, title`, [stepId, this.clock.now()]), 'Open step')
      const o = await must(tx.row(`SELECT opportunity_id, ref FROM core.orders WHERE id = $1`, [s.order_id]), 'Order')
      await recordEvent(tx, actor, { type: 'order.step_done', subject: ['order', s.order_id], opportunityId: o.opportunity_id, visibleTo: ['partner'], summary: `Onboarding step finished on ${o.ref}`, details: { title: s.title } })
    })
  }
}
