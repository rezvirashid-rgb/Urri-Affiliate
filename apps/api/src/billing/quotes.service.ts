import { createHash } from 'node:crypto'
import type { Row, Tx } from '@app/db'
import { addDays, checkInvoiceMargin, type Line, priceLines, screenText, STAGE_TYPES, volumeDiscount, type Workflow } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { assertHidden, hiddenNames, termsOf } from '../catalogue/catalogue.service.ts'
import { money, readPolicy } from '../catalogue/policy.ts'
import { portalLink } from '../customers/links.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { PipelineService } from '../pipeline/pipeline.service.ts'
import { type Actor, Clock, closeTask, Db, must, notify, openTask, queueEmail, recordEvent, requireActive, RuleError, setting, toJson } from '../shared/core.ts'
import { OrdersService } from './orders.service.ts'

export interface QuoteInput {
  quantity: number
  options: Array<{ id: string; quantity: number }>
  discountBps: number
  scope: string; terms: string; validDays: number
  /** Platform only: a special price for the product, extra lines, and the tax rate. */
  unitPrice?: string; taxBps?: number; overrideReason?: string
  custom?: Array<{ name: string; quantity: number; unitPrice: string; unitNet?: string; recurring: boolean }>
}
interface StoredLine extends Line { optionId?: string; custom?: true }
const LOW_MARGIN = 'Below the minimum margin'

@Injectable()
export class QuotesService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(PipelineService) private pipeline: PipelineService, @Inject(LeadsService) private leads: LeadsService, @Inject(OrdersService) private orders: OrdersService) {}

  /** Prices a quote from the catalogue. Anything unusual waits for the platform; everything else is ready to send. */
  async create(actor: Actor, dealId: string, q: QuoteInput): Promise<{ id: string; status: 'approved' | 'waiting_approval' }> {
    await this.pipeline.authorize(actor, dealId)
    const now = this.clock.now(), desk = actor.kind === 'platform'
    if (!desk && (q.unitPrice || q.custom?.length || q.taxBps !== undefined)) throw new RuleError('Only the platform can set special prices')
    return this.db.system(async (tx) => {
      await requireActive(tx, actor)
      const d = await must(tx.row(
        `SELECT o.*, l.country, cp.components, p.name AS product_name, p.sales_control, p.currency, p.billing, p.price_on_request, p.volume_breaks, p.max_discount_bps, pr.id AS price_id, pr.price_minor, s.offer_id
         FROM core.opportunities o JOIN core.leads l ON l.id = o.lead_id JOIN core.commission_policies cp ON cp.id = l.policy_id JOIN core.products p ON p.id = o.product_id JOIN core.current_prices pr ON pr.product_id = p.id JOIN core.current_sources s ON s.product_id = p.id
         WHERE o.id = $1 FOR UPDATE OF o`, [dealId]), 'Deal')
      if (d.stage_type === 'won' || d.stage_type === 'lost') throw new RuleError('This deal is already closed')
      const offer = await must(tx.row(`SELECT * FROM core.supplier_offers WHERE id = $1`, [d.offer_id]), 'Offer')
      const terms = termsOf(offer)
      if (actor.kind === 'partner' && (d.partner_org_id !== actor.orgId || d.sales_control === 'supplier_led')) throw new RuleError('The product team prepares quotes for this deal')
      if (actor.kind === 'supplier' && (terms.model !== 'share' || d.sales_control === 'partner_led')) throw new RuleError('The platform prepares quotes for this deal')

      const lines: StoredLine[] = [{ name: d.product_name, quantity: q.quantity, unitPriceMinor: q.unitPrice ? money(q.unitPrice, d.currency) : d.price_minor, unitNetMinor: terms.model === 'net' ? terms.netPriceMinor : null, recurring: d.billing !== 'one_time' }]
      for (const o of q.options) {
        const x = await must(tx.row(`SELECT * FROM core.product_options WHERE id = $1 AND product_id = $2 AND active`, [o.id, d.product_id]), 'Option')
        lines.push({ optionId: x.id, name: x.name, quantity: o.quantity, unitPriceMinor: x.unit_price_minor, unitNetMinor: terms.model === 'net' ? x.unit_net_minor : null, recurring: x.recurring })
      }
      for (const c of q.custom ?? []) {
        if (terms.model === 'net' && !c.unitNet) throw new RuleError(`Enter what the company receives for "${c.name}"`)
        if (c.recurring && d.billing === 'one_time') throw new RuleError('A one-time product cannot have repeating lines')
        lines.push({ custom: true, name: c.name, quantity: c.quantity, unitPriceMinor: money(c.unitPrice, d.currency), unitNetMinor: terms.model === 'net' ? money(c.unitNet!, d.currency) : null, recurring: c.recurring })
      }
      const discountBps = volumeDiscount(d.volume_breaks, q.quantity) + q.discountBps
      if (discountBps > 9000) throw new RuleError('The total discount can be up to 90%')
      const first = priceLines({ lines, discountBps, terms, first: true })
      const later = d.billing === 'one_time' ? undefined : priceLines({ lines, discountBps, terms, first: false })
      if (first.baseMinor <= 0n) throw new RuleError('The total must be above zero')

      const rate = q.taxBps ?? (await tx.row(`SELECT rate_bps FROM core.tax_rates WHERE country = $1`, [d.country]))?.rate_bps
      const guard = { minMarginBps: await setting(tx, 'min_margin_bps'), gatewayAllowanceBps: await setting(tx, 'gateway_allowance_bps') }
      const policy = readPolicy(d.components)
      const thin = [first, later].some((t) => t && !checkInvoiceMargin(t.baseMinor, t.supplierMinor, policy, guard).ok)
      const reasons: string[] = []
      if (desk) {
        await assertHidden(tx, d.product_id, [q.scope, q.terms, ...(q.custom ?? []).map((c) => c.name)])
        if (rate === undefined) throw new RuleError(`Enter the tax rate. None is set for ${d.country}.`)
        if (thin) this.assertMayGoLow(actor, q.overrideReason)
      } else {
        if (q.discountBps > d.max_discount_bps) reasons.push(`Discount above ${d.max_discount_bps / 100}%`)
        if (d.price_on_request) reasons.push('Price on request')
        if (rate === undefined) reasons.push(`No tax rate for ${d.country}`)
        if (thin) reasons.push(LOW_MARGIN)
        // The wording is checked by a person instead of refused, so an error never confirms who the hidden company is.
        const names = await hiddenNames(tx, d.product_id)
        if (names.length && screenText(`${q.scope}\n${q.terms}`, { supplierIdentifiers: names }).length) reasons.push('Check the wording')
      }
      await tx.rows(`UPDATE core.quotes SET status = 'replaced' WHERE opportunity_id = $1 AND status IN ('waiting_approval', 'approved')`, [dealId])
      const status = reasons.length ? 'waiting_approval' as const : 'approved' as const
      const row = await must(tx.row(
        `INSERT INTO core.quotes (opportunity_id, version, offer_id, price_version_id, org_id, created_by, lines, currency, discount_bps, tax_bps, subtotal_minor, discount_minor, base_minor, recurring_base_minor, scope, terms, valid_until, status, approval_reasons, decision_note, created_at)
         SELECT $1, coalesce(max(version), 0) + 1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20 FROM core.quotes WHERE opportunity_id = $1 RETURNING id, ref`,
        [dealId, d.offer_id, d.price_id, actor.orgId, actor.userId, toJson(lines), d.currency, discountBps, rate ?? null, first.subtotalMinor, first.discountMinor, first.baseMinor, later?.baseMinor ?? 0n, q.scope, q.terms, addDays(now, q.validDays), status, reasons, null, now]), 'Quote')
      if (reasons.length) await openTask(tx, { key: `quote:${row.id}`, kind: 'approve_quote', title: `Check quote ${row.ref}`, opportunityId: dealId, dueAt: addDays(now, 1) })
      await this.leads.touch(tx, d.lead_id)
      await recordEvent(tx, actor, { type: 'quote.created', subject: ['quote', row.id], opportunityId: dealId, summary: `Quote ${row.ref} prepared`, details: { reasons, discountBps, base: first.baseMinor, overrideReason: q.overrideReason } })
      return { id: row.id, status }
    })
  }

  private assertMayGoLow(actor: Actor, reason?: string): void {
    if (actor.role !== 'admin' && actor.role !== 'finance') throw new RuleError('This quote is below the minimum margin. Only finance or an admin can accept that.')
    if (!reason) throw new RuleError('This quote is below the minimum margin. Give a reason to accept it.')
  }

  async decide(actor: Actor, quoteId: string, decision: { status: 'approved'; taxBps?: number; note?: string } | { status: 'rejected'; note: string }): Promise<void> {
    await this.db.system(async (tx) => {
      const q = await this.load(tx, quoteId)
      if (q.status !== 'waiting_approval') throw new RuleError('This quote is not waiting for approval')
      const tax = decision.status === 'approved' ? decision.taxBps ?? q.tax_bps : q.tax_bps
      if (decision.status === 'approved') {
        if (tax === null) throw new RuleError('Enter the tax rate for this customer')
        if (q.approval_reasons.includes(LOW_MARGIN)) this.assertMayGoLow(actor, decision.note)
        await assertHidden(tx, q.product_id, [q.scope, q.terms])
      } else await assertHidden(tx, q.product_id, [decision.note])
      // A note on an approval can hold margin talk, so only a rejection note reaches the seller.
      await tx.rows(`UPDATE core.quotes SET status = $2, tax_bps = $3, decided_by = $4, decision_note = $5 WHERE id = $1`, [quoteId, decision.status, tax, actor.userId, decision.status === 'rejected' ? decision.note : null])
      await closeTask(tx, `quote:${quoteId}`)
      if (q.org_id !== actor.orgId) await notify(tx, { orgId: q.org_id, userId: q.created_by, title: `Quote ${q.ref} ${decision.status === 'approved' ? 'is approved and ready to send' : 'needs changes'}`, opportunityId: q.opportunity_id, email: true })
      await recordEvent(tx, actor, { type: `quote.${decision.status}`, subject: ['quote', quoteId], opportunityId: q.opportunity_id, summary: `Quote ${q.ref} ${decision.status}`, details: { note: decision.note } })
    })
  }

  /** Emails the customer a private link. The seller never receives that link, because it can accept the quote. */
  async send(actor: Actor, quoteId: string): Promise<{ link?: string }> {
    const now = this.clock.now()
    const { opportunity_id } = await must(this.db.system((tx) => tx.row(`SELECT opportunity_id FROM core.quotes WHERE id = $1`, [quoteId])), 'Quote')
    await this.pipeline.authorize(actor, opportunity_id)
    return this.db.system(async (tx) => {
      await requireActive(tx, actor)
      const q = await this.load(tx, quoteId)
      if (actor.kind !== 'platform' && q.org_id !== actor.orgId) throw new RuleError('Only the side that prepared this quote can send it')
      const again = actor.kind === 'platform' && (q.status === 'sent' || q.status === 'viewed')
      if (q.status !== 'approved' && !again) throw new RuleError(q.status === 'waiting_approval' ? 'This quote is still waiting for approval' : 'This quote cannot be sent')
      if (q.valid_until <= now) throw new RuleError('This quote has expired. Prepare a new one.')
      if (!again) {
        await tx.rows(`UPDATE core.quotes SET status = 'replaced' WHERE opportunity_id = $1 AND status IN ('sent', 'viewed')`, [q.opportunity_id])
        await tx.rows(`UPDATE core.quotes SET status = 'sent', sent_at = $2 WHERE id = $1`, [quoteId, now])
      }
      const link = await portalLink(tx, q.customer_id, q.partner_org_id, now, `/quotes/${quoteId}`)
      await queueEmail(tx, { to: q.contact_email, template: 'quote', values: { name: q.contact_name, quote: q.ref, until: q.valid_until.toISOString().slice(0, 10), link } })
      if (again) return { link }
      const order = STAGE_TYPES as readonly string[]
      const next = (q.workflow as Workflow).find((s) => s.type === 'proposal')
      const deal = { ...q, id: q.opportunity_id, ref: q.deal_ref }
      if (next && !next.requires.length && order.indexOf(q.stage_type) < order.indexOf('proposal')) await this.pipeline.setStage(tx, actor, deal, next, { quote: q.ref })
      await this.leads.touch(tx, q.lead_id)
      await openTask(tx, { key: `quote-follow-up:${quoteId}`, kind: 'follow_up', title: `Follow up on quote ${q.ref}`, orgId: q.partner_org_id, opportunityId: q.opportunity_id, dueAt: addDays(now, 3) })
      await recordEvent(tx, actor, { type: 'quote.sent', subject: ['quote', quoteId], opportunityId: q.opportunity_id, partnerOrgId: q.partner_org_id, supplierOrgId: q.supplier_org_id, visibleTo: ['partner', 'supplier'], summary: `Quote ${q.ref} sent to the customer` })
      return actor.kind === 'platform' ? { link } : {}
    })
  }

  // The customer's side. Callers have checked that the quote belongs to this customer. ------------
  async viewed(quoteId: string): Promise<void> {
    await this.db.system(async (tx) => {
      const q = await tx.row(`UPDATE core.quotes SET status = 'viewed', viewed_at = $2 WHERE id = $1 AND status = 'sent' RETURNING ref, opportunity_id`, [quoteId, this.clock.now()])
      if (q) await recordEvent(tx, 'customer', { type: 'quote.viewed', subject: ['quote', quoteId], opportunityId: q.opportunity_id, visibleTo: ['partner'], summary: `Customer opened quote ${q.ref}` })
    })
  }

  /** The customer's typed name, address and a fingerprint of the exact terms are kept, then the order starts on its own. */
  async accept(quoteId: string, by: { name: string; title: string; from: string }): Promise<{ orderId: string }> {
    const now = this.clock.now()
    return this.db.system(async (tx) => {
      const q = await this.load(tx, quoteId)
      if (q.status !== 'sent' && q.status !== 'viewed') throw new RuleError('This quote can no longer be accepted')
      if (q.valid_until <= now) throw new RuleError('This quote has expired. Ask for a new one.')
      const terms = { ref: q.ref, version: q.version, lines: q.lines.map(({ name, quantity, unitPriceMinor, recurring }: Row) => ({ name, quantity, unitPriceMinor, recurring })), currency: q.currency, discountBps: q.discount_bps, taxBps: q.tax_bps, base: q.base_minor, recurringBase: q.recurring_base_minor, scope: q.scope, terms: q.terms, by: by.name, title: by.title, at: now.toISOString() }
      const hash = createHash('sha256').update(toJson(terms)).digest('hex')
      await tx.rows(`UPDATE core.quotes SET status = 'accepted', accepted_at = $2, accepted_name = $3, accepted_title = $4, accepted_from = $5, accepted_hash = $6 WHERE id = $1`, [quoteId, now, by.name, by.title, by.from, hash])
      await tx.rows(`UPDATE core.quotes SET status = 'replaced' WHERE opportunity_id = $1 AND status IN ('waiting_approval', 'approved', 'sent', 'viewed')`, [q.opportunity_id])
      await closeTask(tx, `quote-follow-up:${quoteId}`)
      const deal = await must(tx.row(`SELECT * FROM core.opportunities WHERE id = $1 FOR UPDATE`, [q.opportunity_id]), 'Deal')
      const { orderId } = await this.orders.close(tx, 'customer', deal, { quantity: q.lines.find((l: Row) => !l.optionId && !l.custom).quantity, taxBps: q.tax_bps, quote: q })
      await recordEvent(tx, 'customer', { type: 'quote.accepted', subject: ['quote', quoteId], opportunityId: q.opportunity_id, partnerOrgId: q.partner_org_id, supplierOrgId: q.supplier_org_id, visibleTo: ['partner', 'supplier'], summary: `Customer accepted quote ${q.ref}`, details: { by, hash } })
      return { orderId }
    })
  }

  async decline(quoteId: string, reason: string): Promise<void> {
    await this.db.system(async (tx) => {
      const q = await this.load(tx, quoteId)
      if (q.status !== 'sent' && q.status !== 'viewed') throw new RuleError('This quote is already closed')
      await tx.rows(`UPDATE core.quotes SET status = 'declined', decline_reason = $2 WHERE id = $1`, [quoteId, reason])
      await closeTask(tx, `quote-follow-up:${quoteId}`)
      await recordEvent(tx, 'customer', { type: 'quote.declined', subject: ['quote', quoteId], opportunityId: q.opportunity_id, partnerOrgId: q.partner_org_id, supplierOrgId: q.supplier_org_id, visibleTo: ['partner', 'supplier'], summary: `Customer declined quote ${q.ref}`, details: { reason } })
    })
  }

  async expire(tx: Tx): Promise<void> {
    for (const q of await tx.rows(`UPDATE core.quotes SET status = 'expired' WHERE status IN ('waiting_approval', 'approved', 'sent', 'viewed') AND valid_until < $1 RETURNING id, ref, opportunity_id`, [this.clock.now()])) {
      await closeTask(tx, `quote-follow-up:${q.id}`); await closeTask(tx, `quote:${q.id}`)
      await recordEvent(tx, 'system', { type: 'quote.expired', subject: ['quote', q.id], opportunityId: q.opportunity_id, visibleTo: ['partner'], summary: `Quote ${q.ref} expired` })
    }
  }

  private load(tx: Tx, quoteId: string): Promise<Row> {
    return must(tx.row(
      `SELECT q.*, o.ref AS deal_ref, o.lead_id, o.product_id, o.customer_id, o.partner_org_id, o.supplier_org_id, o.workflow, o.stage_key, o.stage_type, l.contact_email, l.contact_name
       FROM core.quotes q JOIN core.opportunities o ON o.id = q.opportunity_id JOIN core.leads l ON l.id = o.lead_id WHERE q.id = $1 FOR UPDATE OF q`, [quoteId]), 'Quote')
  }
}
