import type { Row, Tx } from '@app/db'
import { checkMargin, type CommissionPolicy, type SupplyTerms, screenText, supplierIdentifiers } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { planOf } from '../identity/identity.service.ts'
import { type Actor, Clock, Db, must, notify, recordEvent, requireActive, RuleError, setting, toJson } from '../shared/core.ts'
import { buildPolicy, money, type PolicyInput, readPolicy } from './policy.ts'
import { workflowNamed } from './workflows.ts'

export const termsOf = (offer: Row): SupplyTerms =>
  offer.pricing_model === 'net' ? { model: 'net', netPriceMinor: offer.net_price_minor } : { model: 'share', totalCommissionBps: offer.total_commission_bps }

/** Every word that would reveal who stands, or has stood, behind a product. Empty when the brand is public. */
export async function hiddenNames(tx: Tx, productId: string): Promise<string[]> {
  const rows = await tx.rows(
    `SELECT DISTINCT o.name, o.website, o.brand_words, p.brand_mode FROM core.products p
     JOIN core.product_sources s ON s.product_id = p.id JOIN core.supplier_offers f ON f.id = s.offer_id JOIN core.organizations o ON o.id = f.supplier_org_id
     WHERE p.id = $1`, [productId])
  if (rows[0]?.brand_mode !== 'platform') return []
  return rows.flatMap((r) => supplierIdentifiers({ name: r.name, website: r.website, extra: r.brand_words }))
}

/** Stops platform staff from accidentally naming the supplier in text a partner will read. */
export async function assertHidden(tx: Tx, productId: string, texts: Array<string | null | undefined>): Promise<void> {
  const names = await hiddenNames(tx, productId)
  const hit = texts.flatMap((t) => (t ? screenText(t, { supplierIdentifiers: names }) : [])).find((f) => f.kind === 'supplier_name')
  if (hit) throw new RuleError(`This text would reveal the hidden company ("${hit.match}"). Please reword it.`)
}

export interface WhiteLabelChecklist { filesRebranded: boolean; metadataRemoved: boolean; neutralDemoAddress: boolean; noCompanyLinks: boolean }

@Injectable()
export class CatalogueService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  // Supplier side ---------------------------------------------------------------
  async submitOffer(actor: Actor, input: { title: string; description: string; categoryId: string; billing: string; currency: string; pricingModel: 'net' | 'share'; netPrice?: string; listPrice?: string; totalCommissionBps?: number; whiteLabelAllowed: boolean; deliveryTerms?: string; details?: Record<string, unknown> }): Promise<{ id: string }> {
    return this.db.system(async (tx) => {
      await requireActive(tx, actor)
      await must(tx.row(`SELECT 1 FROM core.categories WHERE id = $1 AND active`, [input.categoryId]), 'Category')
      const plan = await planOf(tx, actor.orgId)
      const { n } = await must(tx.row(`SELECT count(*)::int AS n FROM core.supplier_offers WHERE supplier_org_id = $1 AND status IN ('submitted', 'approved')`, [actor.orgId]), 'Offers')
      if (plan?.max_products && n >= plan.max_products) throw new RuleError(`Your ${plan.name} plan allows ${plan.max_products} products. Ask the platform to change your plan.`)
      const net = input.pricingModel === 'net'
      if (net ? !input.netPrice : !input.listPrice || !input.totalCommissionBps) throw new RuleError(net ? 'Enter your net price' : 'Enter the selling price and total commission')
      const offer = await must(tx.row(
        `INSERT INTO core.supplier_offers (supplier_org_id, title, description, category_id, billing, currency, pricing_model, net_price_minor, list_price_minor, total_commission_bps, white_label_allowed, delivery_terms, details)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [actor.orgId, input.title, input.description, input.categoryId, input.billing, input.currency, input.pricingModel,
          net ? money(input.netPrice!, input.currency) : null, net ? null : money(input.listPrice!, input.currency), net ? null : input.totalCommissionBps, input.whiteLabelAllowed, input.deliveryTerms ?? '', toJson(input.details ?? {})]), 'Offer')
      await recordEvent(tx, actor, { type: 'offer.submitted', subject: ['offer', offer.id], supplierOrgId: actor.orgId, visibleTo: ['supplier'], summary: 'Offer submitted for review' })
      return { id: offer.id }
    })
  }

  async decideOffer(actor: Actor, offerId: string, decision: 'approved' | 'rejected', note?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const offer = await must(tx.row(`SELECT * FROM core.supplier_offers WHERE id = $1 FOR UPDATE`, [offerId]), 'Offer')
      if (offer.status !== 'submitted') throw new RuleError('This offer has already been reviewed')
      if (decision === 'rejected' && !note) throw new RuleError('Tell the company why the offer was rejected')
      await tx.rows(`UPDATE core.supplier_offers SET status = $2, decision_note = $3 WHERE id = $1`, [offerId, decision, note ?? null])
      await recordEvent(tx, actor, { type: `offer.${decision}`, subject: ['offer', offerId], supplierOrgId: offer.supplier_org_id, visibleTo: ['supplier'], summary: `Offer ${decision}`, details: { note } })
    })
  }

  // Platform side ---------------------------------------------------------------
  async createProduct(actor: Actor, input: { offerId: string; name: string; summary: string; description: string; brandMode: 'platform' | 'supplier'; salesControl: string; workflow: string; productType?: string; price?: string; commission: z.infer<typeof PolicyInput>; overrideReason?: string }): Promise<{ id: string }> {
    return this.db.system(async (tx) => {
      const offer = await must(tx.row(
        `SELECT f.*, c.must_disclose_supplier, c.name AS category_name FROM core.supplier_offers f JOIN core.categories c ON c.id = f.category_id WHERE f.id = $1`, [input.offerId]), 'Offer')
      if (offer.status !== 'approved') throw new RuleError('Approve the offer first')
      const template = await workflowNamed(tx, input.workflow)
      if (input.brandMode === 'platform' && offer.must_disclose_supplier) throw new RuleError(`${offer.category_name} must name the company, so it cannot be sold under the platform brand`)
      if (input.brandMode === 'platform' && !offer.white_label_allowed) throw new RuleError('The company has not allowed this product to be sold under another name')

      const price = this.priceFor(offer, input.price)
      const policy = buildPolicy(input.commission, offer.currency)
      await this.guard(tx, actor, price, offer, policy, input.overrideReason)
      const slug = `${input.name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'product'}`
      const taken = await tx.row(`SELECT count(*)::int AS n FROM core.products WHERE slug = $1 OR slug LIKE $1 || '-%'`, [slug])
      const product = await must(tx.row(
        `INSERT INTO core.products (slug, name, summary, description, category_id, brand_mode, sales_control, workflow_name, workflow, currency, billing, product_type)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [taken!.n ? `${slug}-${taken!.n + 1}` : slug, input.name, input.summary, input.description, offer.category_id, input.brandMode, input.salesControl, template.name, JSON.stringify(template.stages), offer.currency, offer.billing, input.productType ?? 'service']), 'Product')
      await tx.rows(`INSERT INTO core.product_sources (product_id, offer_id) VALUES ($1, $2)`, [product.id, offer.id])
      await tx.rows(`INSERT INTO core.price_versions (product_id, version, price_minor, guard_override_reason, created_by) VALUES ($1, 1, $2, $3, $4)`, [product.id, price, input.overrideReason ?? null, actor.userId])
      await tx.rows(`INSERT INTO core.commission_policies (product_id, version, components, created_by) VALUES ($1, 1, $2, $3)`, [product.id, toJson(policy.components), actor.userId])
      await assertHidden(tx, product.id, [input.name, input.summary, input.description])
      await recordEvent(tx, actor, { type: 'product.created', subject: ['product', product.id], summary: `Product "${input.name}" created`, details: { offer: offer.ref, price } })
      return { id: product.id }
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
  async changePrice(actor: Actor, productId: string, priceText: string, overrideReason?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const { offer, policy } = await this.current(tx, productId)
      if (offer.pricing_model === 'share') throw new RuleError('The company sets this price. Ask them for a new offer, then replace the supplier offer.')
      const price = money(priceText, offer.currency)
      await this.guard(tx, actor, price, offer, policy, overrideReason)
      await this.addPrice(tx, actor, productId, price, overrideReason)
    })
  }

  /** New commission terms for future leads. Leads and customers already registered keep theirs. */
  async changeCommission(actor: Actor, productId: string, input: z.infer<typeof PolicyInput>, overrideReason?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const { offer, price } = await this.current(tx, productId)
      const policy = buildPolicy(input, offer.currency)
      await this.guard(tx, actor, price, offer, policy, overrideReason)
      const v = await must(tx.row(
        `INSERT INTO core.commission_policies (product_id, version, components, created_by) SELECT $1, max(version) + 1, $2, $3 FROM core.commission_policies WHERE product_id = $1 RETURNING version`,
        [productId, toJson(policy.components), actor.userId]), 'Policy')
      await recordEvent(tx, actor, { type: 'product.commission_changed', subject: ['product', productId], summary: `Commission terms updated to version ${v.version}`, details: { overrideReason } })
    })
  }

  /** Puts a different supplier behind the same product. Partners and customers see no change. */
  async replaceSupplier(actor: Actor, productId: string, offerId: string, input: { moveExisting: boolean; reason: string; overrideReason?: string }): Promise<void> {
    await this.db.system(async (tx) => {
      const { product, offer: old, price: oldPrice, policy } = await this.current(tx, productId)
      const next = await must(tx.row(`SELECT * FROM core.supplier_offers WHERE id = $1`, [offerId]), 'Offer')
      if (next.status !== 'approved') throw new RuleError('Approve the new offer first')
      if (next.id === old.id) throw new RuleError('This offer already supplies the product')
      if (next.currency !== product.currency || next.billing !== product.billing) throw new RuleError('The new offer must use the same currency and billing period')
      if (product.brand_mode === 'supplier' && next.supplier_org_id !== old.supplier_org_id) throw new RuleError('This product is sold under the company’s name, so its company cannot be swapped')
      if (product.brand_mode === 'platform' && !next.white_label_allowed) throw new RuleError('The new company has not allowed white-label sales')
      if (next.pricing_model !== old.pricing_model && (await tx.row(`SELECT 1 FROM core.product_options WHERE product_id = $1 AND active`, [productId]))) throw new RuleError('The new offer is priced in a different way. Retire the product options first, then add them again.')
      if (next.pricing_model !== old.pricing_model && input.moveExisting && (await tx.row(`SELECT 1 FROM core.orders WHERE product_id = $1 AND status = 'active' AND quote_id IS NOT NULL`, [productId]))) throw new RuleError('Customers with an accepted quote cannot move to an offer that is priced in a different way')
      const price = next.pricing_model === 'share' ? (next.list_price_minor as bigint) : oldPrice
      await this.guard(tx, actor, price, next, policy, input.overrideReason)

      await tx.rows(`UPDATE core.product_sources SET active_to = now() WHERE product_id = $1 AND active_to IS NULL`, [productId])
      await tx.rows(`INSERT INTO core.product_sources (product_id, offer_id) VALUES ($1, $2)`, [productId, offerId])
      await assertHidden(tx, productId, [product.name, product.summary, product.description])
      if (price !== oldPrice) await this.addPrice(tx, actor, productId, price, input.overrideReason)
      if (input.moveExisting) {
        await tx.rows(`UPDATE core.opportunities SET supplier_org_id = $2 WHERE product_id = $1 AND stage_type <> 'lost'`, [productId, next.supplier_org_id])
        await tx.rows(`UPDATE core.orders SET offer_id = $2 WHERE product_id = $1 AND status = 'active'`, [productId, offerId])
      }
      await recordEvent(tx, actor, { type: 'product.supplier_replaced', subject: ['product', productId], supplierOrgId: next.supplier_org_id, summary: `Supplier replaced for "${product.name}"`, details: { from: old.ref, to: next.ref, ...input } })
    })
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

  private async guard(tx: Tx, actor: Actor, price: bigint, offer: Row, policy: CommissionPolicy, overrideReason?: string): Promise<void> {
    const r = checkMargin(price, termsOf(offer), policy, { minMarginBps: await setting(tx, 'min_margin_bps'), gatewayAllowanceBps: await setting(tx, 'gateway_allowance_bps') })
    if (r.ok) return
    if (!overrideReason) throw new RuleError(`Margin too low: ${Number((r.marginMinor * 10_000n) / r.priceMinor) / 100}% after costs, minimum ${Number((r.requiredMarginMinor * 10_000n) / r.priceMinor) / 100}%. Change the price or commission, or give a reason to override.`)
    if (actor.role !== 'admin' && actor.role !== 'finance') throw new RuleError('Only finance or an admin can accept a price below the minimum margin')
  }

  private async addPrice(tx: Tx, actor: Actor, productId: string, price: bigint, overrideReason?: string): Promise<void> {
    const v = await must(tx.row(
      `INSERT INTO core.price_versions (product_id, version, price_minor, guard_override_reason, created_by) SELECT $1, max(version) + 1, $2, $3, $4 FROM core.price_versions WHERE product_id = $1 RETURNING version`,
      [productId, price, overrideReason ?? null, actor.userId]), 'Price')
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
         ON CONFLICT (partner_org_id, product_id) DO UPDATE SET status = $5, agreement_version = $3, pitch = $4, flags = $6, supplier_opinion = 'pending', supplier_note = NULL, applied_at = now() RETURNING id`,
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
