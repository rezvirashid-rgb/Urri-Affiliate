import { assertQualified } from '../shared/qualify.ts'
import { formatMoney } from '@app/domain'
import type { Row, Tx } from '@app/db'
import { checkMargin, type CommissionPolicy, type SupplyTerms, screenText, supplierIdentifiers, withCampaignRate } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { notifyDesk, type Actor, Clock, Db, must, notify, recordEvent, requireActive, RuleError, setting, toJson } from '../shared/core.ts'
import { buildPolicy, money, type PolicyInput, readPolicy } from './policy.ts'
import { workflowNamed } from './workflows.ts'

export const termsOf = (offer: Row): SupplyTerms =>
  offer.pricing_model === 'net' ? { model: 'net', netPriceMinor: offer.net_price_minor } : { model: 'share', totalCommissionBps: offer.total_commission_bps }

/** Every word that would reveal who stands, or has stood, behind a product. Empty when the brand is public. */
export async function hiddenNames(tx: Tx, productId: string | null): Promise<string[]> {
  const rows = await tx.rows(
    `SELECT DISTINCT o.name, o.website, o.brand_words FROM core.products p
     JOIN core.product_sources s ON s.product_id = p.id JOIN core.supplier_offers f ON f.id = s.offer_id JOIN core.organizations o ON o.id = f.supplier_org_id
     WHERE p.brand_mode = 'platform' AND ($1::uuid IS NULL OR p.id = $1)`, [productId])
  return rows.flatMap((r) => supplierIdentifiers({ name: r.name, website: r.website, extra: r.brand_words }))
}

/** Stops platform staff from accidentally naming the supplier in text a partner will read. */
export async function assertHidden(tx: Tx, productId: string | null, texts: Array<string | null | undefined>): Promise<void> {
  const names = await hiddenNames(tx, productId)
  const hit = texts.flatMap((t) => (t ? screenText(t, { supplierIdentifiers: names }) : [])).find((f) => f.kind === 'supplier_name')
  if (hit) throw new RuleError(`This text would reveal the supplier ("${hit.match}"). Please reword it.`)
}

export interface SupplyInput {
  supplierId: string; categoryId: string; billing: 'one_time' | 'monthly' | 'annual'; currency: string; pricingModel: 'net' | 'share'
  netPrice?: string; listPrice?: string; totalCommissionBps?: number; whiteLabelAllowed: boolean; deliveryTerms?: string
}
export interface ProductInput {
  /** Exactly one of these: an existing purchase price, or a new one. */
  offerId?: string; supply?: SupplyInput
  name: string; summary: string; description: string; features?: string[]; brandMode: 'platform' | 'supplier'; salesControl: string; workflow?: string; productType?: string
  price?: string; commission: z.infer<typeof PolicyInput>; overrideReason?: string
}

export interface WhiteLabelChecklist { filesRebranded: boolean; metadataRemoved: boolean; neutralDemoAddress: boolean; noCompanyLinks: boolean }

@Injectable()
export class CatalogueService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  // Buying -------------------------------------------------------------------------
  /** Records what a supplier charges for something. An entry never changes: a new cost is a new entry, so old sales keep their cost. */
  async addOffer(actor: Actor, supply: SupplyInput & { title: string; description?: string }): Promise<{ id: string }> {
    return this.db.system(async (tx) => ({ id: (await this.insertOffer(tx, actor, supply)).id }))
  }
  private async insertOffer(tx: Tx, actor: Actor, i: SupplyInput & { title: string; description?: string }): Promise<Row> {
    const supplier = await must(tx.row(`SELECT status FROM core.organizations WHERE id = $1 AND kind = 'supplier'`, [i.supplierId]), 'Supplier')
    if (supplier.status !== 'active') throw new RuleError('This supplier is suspended')
    await must(tx.row(`SELECT 1 FROM core.categories WHERE id = $1 AND active`, [i.categoryId]), 'Category')
    const net = i.pricingModel === 'net'
    if (net ? !i.netPrice : !i.listPrice || !i.totalCommissionBps) throw new RuleError(net ? 'Enter what you pay the supplier' : 'Enter the selling price and total commission')
    const offer = await must(tx.row(
      `INSERT INTO core.supplier_offers (supplier_org_id, title, description, category_id, billing, currency, pricing_model, net_price_minor, list_price_minor, total_commission_bps, white_label_allowed, delivery_terms, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'approved') RETURNING *`,
      [i.supplierId, i.title, i.description ?? '', i.categoryId, i.billing, i.currency, i.pricingModel, net ? money(i.netPrice!, i.currency) : null, net ? null : money(i.listPrice!, i.currency), net ? null : i.totalCommissionBps, i.whiteLabelAllowed, i.deliveryTerms ?? '']), 'Purchase price')
    await recordEvent(tx, actor, { type: 'offer.added', subject: ['offer', offer.id], supplierOrgId: i.supplierId, summary: 'Purchase price added', details: { ref: offer.ref, netPrice: i.netPrice, listPrice: i.listPrice } })
    return offer
  }

  // Selling ------------------------------------------------------------------------
  createProduct(actor: Actor, input: ProductInput): Promise<{ id: string }> { return this.db.system((tx) => this.create(tx, actor, input)) }

  /** Adds a draft product together with what it costs, or on top of a purchase price that already exists. */
  async create(tx: Tx, actor: Actor, input: ProductInput): Promise<{ id: string }> {
    if (!input.offerId === !input.supply) throw new RuleError('Choose the supplier and enter what you pay')
    const offerId = input.offerId ?? (await this.insertOffer(tx, actor, { ...input.supply!, title: input.name, description: input.description })).id
    const offer = await must(tx.row(
      `SELECT f.*, c.must_disclose_supplier, c.name AS category_name FROM core.supplier_offers f JOIN core.categories c ON c.id = f.category_id WHERE f.id = $1`, [offerId]), 'Purchase price')
    if (offer.status !== 'approved') throw new RuleError('This purchase price is no longer in use')
    const template = await workflowNamed(tx, input.workflow ?? (offer.billing === 'one_time' ? 'service' : 'subscription'))
    if (input.brandMode === 'platform' && offer.must_disclose_supplier) throw new RuleError(`${offer.category_name} must name the supplier, so it cannot be sold under your own brand`)
    if (input.brandMode === 'platform' && !offer.white_label_allowed) throw new RuleError('The supplier has not allowed this product to be sold under another name')

    const price = this.priceFor(offer, input.price)
    const policy = buildPolicy(input.commission, offer.currency)
    await this.guard(tx, actor, price, offer, policy, input.overrideReason)
    const slug = `${input.name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'product'}`
    const taken = await tx.row(`SELECT count(*)::int AS n FROM core.products WHERE slug = $1 OR slug LIKE $1 || '-%'`, [slug])
    const product = await must(tx.row(
      `INSERT INTO core.products (slug, name, summary, description, category_id, brand_mode, sales_control, workflow_name, workflow, currency, billing, product_type, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [taken!.n ? `${slug}-${taken!.n + 1}` : slug, input.name, input.summary, input.description, offer.category_id, input.brandMode, input.salesControl, template.name, JSON.stringify(template.stages), offer.currency, offer.billing, input.productType ?? 'service',
        toJson(input.features?.length ? { features: input.features } : {})]), 'Product')
    await tx.rows(`INSERT INTO core.product_sources (product_id, offer_id) VALUES ($1, $2)`, [product.id, offer.id])
    await tx.rows(`INSERT INTO core.price_versions (product_id, version, price_minor, guard_override_reason, created_by) VALUES ($1, 1, $2, $3, $4)`, [product.id, price, input.overrideReason ?? null, actor.userId])
    await tx.rows(`INSERT INTO core.commission_policies (product_id, version, components, created_by) VALUES ($1, 1, $2, $3)`, [product.id, toJson(policy.components), actor.userId])
    await assertHidden(tx, product.id, [input.name, input.summary, input.description, ...(input.features ?? [])])
    await recordEvent(tx, actor, { type: 'product.created', subject: ['product', product.id], summary: `Product "${input.name}" created`, details: { offer: offer.ref, price } })
    return { id: product.id }
  }

  /** The supplier charges a different amount from now on. Orders already placed keep their cost unless `moveExisting` is set. */
  async changeCost(actor: Actor, productId: string, cost: string, input: { moveExisting: boolean; reason: string; overrideReason?: string }): Promise<void> {
    await this.db.system(async (tx) => {
      const { offer: f } = await this.current(tx, productId)
      if (f.pricing_model === 'share') throw new RuleError('This product is bought for a share of its price. Replace the supplier entry instead.')
      const next = await this.insertOffer(tx, actor, { supplierId: f.supplier_org_id, title: f.title, description: f.description, categoryId: f.category_id, billing: f.billing, currency: f.currency, pricingModel: 'net', netPrice: cost, whiteLabelAllowed: f.white_label_allowed, deliveryTerms: f.delivery_terms })
      await this.replace(tx, actor, productId, next.id, input)
      await tx.rows(`UPDATE core.supplier_offers SET status = 'withdrawn' WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM core.current_sources s WHERE s.offer_id = $1)`, [f.id])
    })
  }

  async publish(actor: Actor, productId: string, checklist: WhiteLabelChecklist): Promise<void> {
    await this.db.system(async (tx) => {
      const p = await must(tx.row(`SELECT p.*, c.regulated FROM core.products p JOIN core.categories c ON c.id = p.category_id WHERE p.id = $1 FOR UPDATE OF p`, [productId]), 'Product')
      if (p.status === 'published') throw new RuleError('This product is already published')
      if (p.brand_mode === 'platform') {
        const missing = Object.entries(checklist).filter(([, done]) => !done).map(([k]) => k.replace(/([A-Z])/g, ' $1').toLowerCase())
        if (missing.length) throw new RuleError(`Finish the white-label check first: ${missing.join(', ')}`)
        await assertHidden(tx, productId, [p.name, p.summary, p.description])
      }
      if (p.regulated && !(await tx.row(`SELECT 1 FROM core.category_countries WHERE category_id = $1`, [p.category_id]))) throw new RuleError('This category is regulated. Enable at least one country after legal review.')
      if (p.training_required && await setting(tx, 'training_needs_course') && !(await tx.row(`SELECT 1 FROM core.courses WHERE product_id = $1 AND status = 'published'`, [productId]))) throw new RuleError('Publish a course for this product first, or record why it needs no training')
      await tx.rows(`UPDATE core.products SET status = 'published' WHERE id = $1`, [productId])
      await recordEvent(tx, actor, { type: 'product.published', subject: ['product', productId], summary: `Product "${p.name}" published`, details: { checklist } })
    })
  }

  async pause(actor: Actor, productId: string): Promise<void> {
    await this.db.system(async (tx) => {
      const p = await must(tx.row(`UPDATE core.products SET status = 'paused' WHERE id = $1 AND status = 'published' RETURNING name`, [productId]), 'Published product')
      await recordEvent(tx, actor, { type: 'product.paused', subject: ['product', productId], summary: `Product "${p.name}" paused` })
    })
  }

  /** New price for future orders. Orders already placed keep the price they were sold at. */
  async changePrice(actor: Actor, productId: string, priceText: string, overrideReason?: string, from?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const { offer, policy } = await this.current(tx, productId)
      if (offer.pricing_model === 'share') throw new RuleError('The supplier sets this price. Add their new price, then replace the supplier.')
      const price = money(priceText, offer.currency)
      await this.guard(tx, actor, price, offer, policy, overrideReason, productId)
      await this.oneAtATime(tx, productId, 'commission_policies')
      await this.addPrice(tx, actor, productId, price, overrideReason, from)
    })
  }

  /** New commission terms for future leads. Leads and customers already registered keep theirs. */
  async changeCommission(actor: Actor, productId: string, input: z.infer<typeof PolicyInput>, overrideReason?: string, from?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const { offer, price } = await this.current(tx, productId)
      const policy = buildPolicy(input, offer.currency)
      await this.guard(tx, actor, price, offer, policy, overrideReason, productId)
      await this.oneAtATime(tx, productId, 'price_versions')
      const later = this.later(from)
      const v = await must(tx.row(
        `INSERT INTO core.commission_policies (product_id, version, components, created_by, effective_from) SELECT $1, max(version) + 1, $2, $3, coalesce($4::date, '2000-01-01') FROM core.commission_policies WHERE product_id = $1 RETURNING version`,
        [productId, toJson(policy.components), actor.userId, later ?? null]), 'Policy')
      const { name } = await must(tx.row(`SELECT name FROM core.products WHERE id = $1`, [productId]), 'Product')
      await this.tellSellers(tx, productId, `The commission terms of ${name} change ${later ? `on ${later}` : 'today'}. Referrals you already registered keep their terms.`, 'products')
      await recordEvent(tx, actor, { type: 'product.commission_changed', subject: ['product', productId], summary: `Commission terms updated to version ${v.version}`, details: { overrideReason } })
    })
  }

  /** Puts a different supplier behind the same product. Partners and customers see no change. */
  replaceSupplier(actor: Actor, productId: string, offerId: string, input: { moveExisting: boolean; reason: string; overrideReason?: string }): Promise<void> {
    return this.db.system((tx) => this.replace(tx, actor, productId, offerId, input))
  }
  private async replace(tx: Tx, actor: Actor, productId: string, offerId: string, input: { moveExisting: boolean; reason: string; overrideReason?: string }): Promise<void> {
    const { product, offer: old, price: oldPrice, policy } = await this.current(tx, productId)
    const next = await must(tx.row(`SELECT * FROM core.supplier_offers WHERE id = $1`, [offerId]), 'Offer')
    if (next.status !== 'approved') throw new RuleError('This purchase price is no longer in use')
    if (next.id === old.id) throw new RuleError('This supplier entry already stands behind the product')
    if (next.currency !== product.currency || next.billing !== product.billing) throw new RuleError('The new offer must use the same currency and billing period')
    if (product.brand_mode === 'supplier' && next.supplier_org_id !== old.supplier_org_id) throw new RuleError('This product is sold under the supplier’s name, so its supplier cannot be swapped')
    if (product.brand_mode === 'platform' && !next.white_label_allowed) throw new RuleError('The new supplier has not allowed sales under another name')
    if (next.pricing_model !== old.pricing_model && (await tx.row(`SELECT 1 FROM core.product_options WHERE product_id = $1 AND active`, [productId]))) throw new RuleError('The new offer is priced in a different way. Retire the product options first, then add them again.')
    if (next.pricing_model !== old.pricing_model && input.moveExisting && (await tx.row(`SELECT 1 FROM core.orders WHERE product_id = $1 AND status = 'active' AND quote_id IS NOT NULL`, [productId]))) throw new RuleError('Customers with an accepted quote cannot move to an offer that is priced in a different way')
    const price = next.pricing_model === 'share' ? (next.list_price_minor as bigint) : oldPrice
    await this.guard(tx, actor, price, next, policy, input.overrideReason, product.id)

    await tx.rows(`UPDATE core.product_sources SET active_to = now() WHERE product_id = $1 AND active_to IS NULL`, [productId])
    await tx.rows(`INSERT INTO core.product_sources (product_id, offer_id) VALUES ($1, $2)`, [productId, offerId])
    await assertHidden(tx, productId, [product.name, product.summary, product.description])
    if (price !== oldPrice) await this.addPrice(tx, actor, productId, price, input.overrideReason)
    if (input.moveExisting) {
      await tx.rows(`UPDATE core.opportunities SET supplier_org_id = $2 WHERE product_id = $1 AND stage_type <> 'lost'`, [productId, next.supplier_org_id])
      await tx.rows(`UPDATE core.orders SET offer_id = $2 WHERE product_id = $1 AND status = 'active'`, [productId, offerId])
    }
    await recordEvent(tx, actor, { type: 'product.supplier_replaced', subject: ['product', productId], supplierOrgId: next.supplier_org_id, summary: `${next.supplier_org_id === old.supplier_org_id ? 'Purchase price changed' : 'Supplier replaced'} for "${product.name}"`, details: { from: old.ref, to: next.ref, ...input } })
  }

  async allowCountry(actor: Actor, categoryId: string, country: string, legalNote: string): Promise<void> {
    await this.db.system(async (tx) => {
      const c = await must(tx.row(`SELECT name, regulated FROM core.categories WHERE id = $1`, [categoryId]), 'Category')
      if (!c.regulated) throw new RuleError('This category is already open in every country')
      await tx.rows(`INSERT INTO core.category_countries (category_id, country, legal_note) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [categoryId, country, legalNote])
      await recordEvent(tx, actor, { type: 'category.country_enabled', subject: ['category', categoryId], summary: `${c.name} enabled in ${country}`, details: { legalNote } })
    })
  }

  private priceFor(offer: Row, priceText?: string): bigint {
    if (offer.pricing_model === 'share') return offer.list_price_minor
    if (!priceText) throw new RuleError('Set a selling price')
    return money(priceText, offer.currency)
  }

  private async current(tx: Tx, productId: string) {
    const product = await must(tx.row(`SELECT * FROM core.products WHERE id = $1 FOR UPDATE`, [productId]), 'Product')
    const offer = await must(tx.row(`SELECT f.* FROM core.current_sources s JOIN core.supplier_offers f ON f.id = s.offer_id WHERE s.product_id = $1`, [productId]), 'Offer')
    const price = (await must(tx.row(`SELECT price_minor FROM core.current_prices WHERE product_id = $1`, [productId]), 'Price')).price_minor as bigint
    const policy = readPolicy((await must(tx.row(`SELECT components FROM core.current_policies WHERE product_id = $1`, [productId]), 'Policy')).components)
    return { product, offer, price, policy }
  }

  private async guard(tx: Tx, actor: Actor, price: bigint, offer: Row, policy: CommissionPolicy, overrideReason?: string, productId?: string): Promise<void> {
    // A running or coming campaign may pay more than the terms do, so it counts too.
    const campaign = productId ? (await tx.row(`SELECT max(rate_bps) AS bps FROM core.campaigns WHERE product_id = $1 AND ends_on >= $2::date`, [productId, this.clock.now()]))?.bps : null
    const r = checkMargin(price, termsOf(offer), withCampaignRate(policy, campaign), { minMarginBps: await setting(tx, 'min_margin_bps'), gatewayAllowanceBps: await setting(tx, 'gateway_allowance_bps') })
    if (r.ok) return
    if (!overrideReason) throw new RuleError(`Margin too low: ${Number((r.marginMinor * 10_000n) / r.priceMinor) / 100}% after costs, minimum ${Number((r.requiredMarginMinor * 10_000n) / r.priceMinor) / 100}%. Change the price or commission, or give a reason to override.`)
    if (actor.role !== 'admin' && actor.role !== 'finance') throw new RuleError('Only finance or an admin can accept a price below the minimum margin')
  }

  /** Partners who sell a product are told when something about it changes. */
  private async tellSellers(tx: Tx, productId: string, title: string, place: string): Promise<void> {
    for (const s of await tx.rows(`SELECT partner_org_id FROM core.partnerships WHERE product_id = $1 AND status = 'approved'`, [productId])) await notify(tx, { orgId: s.partner_org_id, action: 'catalogue', title, place, email: true })
  }
  /** Whether new links, enquiries and referrals are taken. Referrals already running are not touched. */
  async setAvailability(actor: Actor, productId: string, availability: 'active' | 'unavailable' | 'paused' | 'discontinued'): Promise<void> {
    await this.db.system(async (tx) => {
      const p = await must(tx.row(`SELECT name, availability FROM core.products WHERE id = $1 FOR UPDATE`, [productId]), 'Product')
      if (p.availability === availability) return
      await tx.rows(`UPDATE core.products SET availability = $2 WHERE id = $1`, [productId, availability])
      const said = { active: 'is available again', unavailable: 'is temporarily unavailable. Do not start new referrals for now', paused: 'is paused. New links and referrals are not taken', discontinued: 'is discontinued. Your referrals and earnings stay as they are' }[availability]
      await this.tellSellers(tx, productId, `${p.name} ${said}.`, 'products')
      await recordEvent(tx, actor, { type: 'product.availability_changed', subject: ['product', productId], summary: `Product ${availability}`, details: { from: p.availability, to: availability } })
    })
  }
  async saveCampaign(actor: Actor, c: { id?: string; productId: string; title: string; terms: string; eligibility?: string; specialRules?: string; startsOn: string; endsOn: string; needsApproval: boolean; maxPartners?: number; rateBps?: number; targetKind?: 'leads' | 'wins'; targetCount?: number; overrideReason?: string }): Promise<void> {
    if (!c.targetKind !== !c.targetCount) throw new RuleError('A target needs both what is counted and how many')
    if (c.maxPartners && !c.needsApproval) throw new RuleError('A limit on partners needs joining to be approved')
    if (c.endsOn < c.startsOn) throw new RuleError('The end date is before the start date')
    await this.db.system(async (tx) => {
      const p = await must(tx.row(`SELECT name FROM core.products WHERE id = $1`, [c.productId]), 'Product')
      if (c.rateBps) {
        const now = await this.current(tx, c.productId)
        if (!now.policy.components.some((x) => x.kind === 'percent')) throw new RuleError('This product pays no percentage commission, so a campaign rate cannot apply')
        await this.guard(tx, actor, now.price, now.offer, withCampaignRate(now.policy, c.rateBps), c.overrideReason)
      }
      const v = [c.productId, c.title, c.terms, c.eligibility ?? null, c.specialRules ?? null, c.startsOn, c.endsOn]
      const row = c.id
        ? await must(tx.row(`UPDATE core.campaigns SET product_id = $1, title = $2, terms = $3, eligibility = $4, special_rules = $5, starts_on = $6, ends_on = $7 WHERE id = $8 RETURNING id`, [...v, c.id]), 'Campaign')
        : await must(tx.row(`INSERT INTO core.campaigns (product_id, title, terms, eligibility, special_rules, starts_on, ends_on, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`, [...v, actor.userId]), 'Campaign')
      await tx.rows(`UPDATE core.campaigns SET needs_approval = $2, max_partners = $3, rate_bps = $4, target_kind = $5, target_count = $6 WHERE id = $1`, [row.id, c.needsApproval, c.maxPartners ?? null, c.rateBps ?? null, c.targetKind ?? null, c.targetCount ?? null])
      if (!c.id) await this.tellSellers(tx, c.productId, `New campaign for ${p.name}: ${c.title}, until ${c.endsOn}.`, 'campaigns')
      await recordEvent(tx, actor, { type: c.id ? 'campaign.changed' : 'campaign.created', subject: ['campaign', row.id], summary: `Campaign "${c.title}" ${c.id ? 'changed' : 'created'}`, details: { startsOn: c.startsOn, endsOn: c.endsOn } })
    })
  }
  /** Asks to take part in a campaign that needs approval. */
  async joinCampaign(actor: Actor, id: string): Promise<void> {
    await this.db.system(async (tx) => {
      await requireActive(tx, actor)
      const c = await must(tx.row(`SELECT * FROM core.campaigns WHERE id = $1 FOR UPDATE`, [id]), 'Campaign')
      if (!c.needs_approval) throw new RuleError('This campaign is open to everyone who sells the product. There is nothing to join.')
      if (!(await tx.row(`SELECT 1 FROM core.partnerships WHERE product_id = $1 AND partner_org_id = $2 AND status = 'approved'`, [c.product_id, actor.orgId]))) throw new RuleError('You need approval to sell this product first')
      if (await tx.row(`SELECT 1 FROM core.campaigns WHERE id = $1 AND ends_on < $2::date`, [id, this.clock.now()])) throw new RuleError('This campaign has ended')
      await assertQualified(tx, actor.userId, actor.orgId, c.product_id, this.clock.now())
      await this.assertPlace(tx, c)
      const done = await tx.row(`INSERT INTO core.campaign_joins (campaign_id, org_id, requested_by, requested_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING org_id`, [id, actor.orgId, actor.userId, this.clock.now()])
      if (!done) throw new RuleError('You have already asked to join this campaign')
      await notifyDesk(tx, { title: `${actor.orgName} asked to join the campaign "${c.title}"` })
      await recordEvent(tx, actor, { type: 'campaign.join_requested', subject: ['campaign', id], summary: 'Asked to join a campaign' })
    })
  }
  async decideJoin(actor: Actor, id: string, orgId: string, approve: boolean, note?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const c = await must(tx.row(`SELECT * FROM core.campaigns WHERE id = $1 FOR UPDATE`, [id]), 'Campaign')
      if (approve) await this.assertPlace(tx, c)
      await must(tx.row(`UPDATE core.campaign_joins SET status = $3, decided_by = $4, decided_at = $5, note = $6 WHERE campaign_id = $1 AND org_id = $2 AND status = 'requested' RETURNING org_id`, [id, orgId, approve ? 'approved' : 'declined', actor.userId, this.clock.now(), note ?? null]), 'Request')
      await notify(tx, { orgId, action: 'catalogue', category: 'campaigns', title: approve ? `You joined the campaign "${c.title}"` : `Your request to join "${c.title}" was not accepted`, email: true })
      await recordEvent(tx, actor, { type: `campaign.join_${approve ? 'approved' : 'declined'}`, subject: ['campaign', id], summary: `Campaign request ${approve ? 'approved' : 'declined'}` })
    })
  }
  private async assertPlace(tx: Tx, c: Row): Promise<void> {
    if (!c.max_partners) return
    const { n } = await must(tx.row(`SELECT count(*)::int AS n FROM core.campaign_joins WHERE campaign_id = $1 AND status = 'approved'`, [c.id]), 'Campaign')
    if (n >= c.max_partners) throw new RuleError('This campaign has no places left')
  }
  async setTarget(id: string, orgId: string, count: number): Promise<void> {
    await this.db.system(async (tx) => {
      await must(tx.row(`SELECT 1 FROM core.campaigns WHERE id = $1 AND target_kind IS NOT NULL`, [id]), 'Campaign with a target')
      await tx.rows(`INSERT INTO core.campaign_targets (campaign_id, org_id, target_count) VALUES ($1, $2, $3) ON CONFLICT (campaign_id, org_id) DO UPDATE SET target_count = $3`, [id, orgId, count])
    })
  }

  /** A week and a day before a campaign ends. */
  async campaignEndings(tx: Tx, today: Date): Promise<void> {
    for (const [column, days, words] of [['warned_day', 1, 'ends tomorrow'], ['warned_week', 7, 'ends within a week']] as const) {
      const soon = await tx.rows(`UPDATE core.campaigns SET ${column} = ends_on${column === 'warned_day' ? ', warned_week = ends_on' : ''} WHERE ends_on >= $1::date AND ends_on <= $1::date + $2::int AND starts_on <= $1::date AND ${column} IS DISTINCT FROM ends_on RETURNING product_id, title, ends_on::text AS ends`, [today, days])
      for (const c of soon) await this.tellSellers(tx, c.product_id, `Campaign "${c.title}" ${words}, on ${c.ends}.`, 'campaigns')
    }
  }

  private later(from?: string): string | undefined {
    return from && from > this.clock.now().toISOString().slice(0, 10) ? from : undefined
  }
  /** A price and commission terms are checked together, so only one of them may be waiting for its day. */
  private async oneAtATime(tx: Tx, productId: string, other: 'price_versions' | 'commission_policies'): Promise<void> {
    const waiting = await tx.row(`SELECT effective_from::text AS on FROM core.${other} WHERE product_id = $1 AND effective_from > current_date LIMIT 1`, [productId])
    if (waiting) throw new RuleError(`Another change to this product starts on ${waiting.on}. Make this one after that.`)
  }
  private async addPrice(tx: Tx, actor: Actor, productId: string, price: bigint, overrideReason?: string, from?: string): Promise<void> {
    const later = this.later(from)
    const v = await must(tx.row(
      `INSERT INTO core.price_versions (product_id, version, price_minor, guard_override_reason, created_by, effective_from) SELECT $1, max(version) + 1, $2, $3, $4, coalesce($5::date, '2000-01-01') FROM core.price_versions WHERE product_id = $1 RETURNING version`,
      [productId, price, overrideReason ?? null, actor.userId, later ?? null]), 'Price')
    const p = await must(tx.row(`SELECT p.name, p.currency, (SELECT price_minor FROM core.price_versions WHERE product_id = p.id AND version = $2) AS old FROM core.products p WHERE p.id = $1`, [productId, v.version - 1]), 'Product')
    await this.tellSellers(tx, productId, `The price of ${p.name} ${later ? `changes on ${later}` : 'changed'} from ${formatMoney(p.old, p.currency)} to ${formatMoney(price, p.currency)}. Quotes already sent keep their price.`, 'products')
    await recordEvent(tx, actor, { type: 'product.price_changed', subject: ['product', productId], summary: `Price updated to version ${v.version}`, details: { price, overrideReason } })
  }

  // Partnerships ------------------------------------------------------------------
  async apply(actor: Actor, productId: string, agreementVersion: number, pitch?: string): Promise<{ status: 'applied' | 'approved' }> {
    return this.db.system(async (tx) => {
      await requireActive(tx, actor)
      const p = await must(tx.row(
        `SELECT p.name, p.recruitment, p.category_id, p.allow_competing, p.allow_sub_partners, ps.status AS mine, o.lead_partner_id FROM core.products p JOIN core.organizations o ON o.id = $2 LEFT JOIN core.partnerships ps ON ps.product_id = p.id AND ps.partner_org_id = $2
         WHERE p.id = $1 AND p.status = 'published' AND (p.recruitment <> 'invite' OR ps.id IS NOT NULL)`, [productId, actor.orgId]), 'Product')
      if (p.mine && p.mine !== 'rejected' && p.mine !== 'invited') throw new RuleError('You have already applied for this product')
      if (p.lead_partner_id && !p.allow_sub_partners) throw new RuleError('This product is only open to partners who joined directly')
      const current = await must(tx.row(`SELECT max(version) AS v FROM core.agreements`), 'Agreement')
      if (current.v !== agreementVersion) throw new RuleError('The partner agreement has changed. Please read the new version.')
      // Selling a rival product is a question for the desk, never an automatic no.
      const rivals = await tx.rows(`SELECT x.name FROM core.partnerships ps JOIN core.products x ON x.id = ps.product_id WHERE ps.partner_org_id = $1 AND ps.status = 'approved' AND x.category_id = $2 AND x.id <> $3 AND NOT (x.allow_competing AND $4)`, [actor.orgId, p.category_id, productId, p.allow_competing])
      const flags = rivals.map((r) => `Already sells ${r.name}`)
      const status = !flags.length && (p.recruitment === 'open' || p.mine === 'invited') ? 'approved' as const : 'applied' as const
      const row = await must(tx.row(
        `INSERT INTO core.partnerships (partner_org_id, product_id, agreement_version, pitch, status, flags) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (partner_org_id, product_id) DO UPDATE SET status = $5, agreement_version = $3, pitch = $4, flags = $6, applied_at = now() RETURNING id`,
        [actor.orgId, productId, agreementVersion, pitch ?? '', status, flags]), 'Application')
      await recordEvent(tx, actor, { type: status === 'approved' ? 'partnership.approved' : 'partnership.applied', subject: ['partnership', row.id], partnerOrgId: actor.orgId, summary: `Applied to sell "${p.name}"`, details: { agreementVersion, automatic: status === 'approved', flags } })
      return { status }
    })
  }

  async decidePartnership(actor: Actor, id: string, status: 'approved' | 'rejected' | 'suspended'): Promise<void> {
    await this.db.system(async (tx) => {
      const p = await must(tx.row(`UPDATE core.partnerships ps SET status = $2 FROM core.products p WHERE ps.id = $1 AND p.id = ps.product_id RETURNING ps.partner_org_id, p.name`, [id, status]), 'Application')
      await notify(tx, { orgId: p.partner_org_id, action: 'catalogue', title: { approved: `You can now sell ${p.name}`, rejected: `Your application for ${p.name} was not accepted`, suspended: `Selling ${p.name} is paused for you` }[status], place: 'products', email: true })
      await recordEvent(tx, actor, { type: `partnership.${status}`, subject: ['partnership', id], partnerOrgId: p.partner_org_id, summary: `Partner application ${status}` })
    })
  }

  async changeSetting(actor: Actor, key: string, value: number): Promise<void> {
    await this.db.system(async (tx) => {
      const before = await must(tx.row(`SELECT value, label FROM core.settings WHERE key = $1 FOR UPDATE`, [key]), 'Setting')
      if (key.endsWith('_bps') && value > 10_000) throw new RuleError('A percentage cannot be above 100%')
      await tx.rows(`UPDATE core.settings SET value = $2 WHERE key = $1`, [key, value])
      await recordEvent(tx, actor, { type: 'setting.changed', subject: ['organization', actor.orgId], summary: `Setting changed: ${before.label}`, details: { key, from: before.value, to: value } })
    })
  }
}
