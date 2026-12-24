import { buildWorkflow, type StageType, validateBreaks, type VolumeBreak, WORKFLOW_TEMPLATES } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { FilesService, type Upload } from '../files/files.service.ts'
import { type Actor, Clock, Db, must, notify, recordEvent, requireActive, RuleError, toJson } from '../shared/core.ts'
import { assertHidden } from './catalogue.service.ts'
import { money } from './policy.ts'

export interface ListingInput {
  name?: string; summary?: string; description?: string; productType: string; industries: string[]; segments: string[]; countries: string[]
  problems?: string; features: string[]; alternatives?: string; requirements?: string; support?: string
  priceOnRequest: boolean; maxDiscountBps: number; volumeBreaks: VolumeBreak[]; recruitment: 'open' | 'approval' | 'invite'; trainingRequired: boolean; allowCompeting: boolean; allowSubPartners: boolean
  attribution: 'lead_owner' | 'first_touch' | 'last_touch'; onboarding: string[]; salesControl?: string
}

/** Everything about a listing except its price, commission and supplier, which have their own checks. */
@Injectable()
export class ListingService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(FilesService) private files: FilesService) {}

  async edit(me: Actor, productId: string, l: ListingInput): Promise<void> {
    const errors = validateBreaks(l.volumeBreaks)
    if (errors.length) throw new RuleError(errors.join('; '))
    await this.db.system(async (tx) => {
      const p = await must(tx.row(`SELECT * FROM core.products WHERE id = $1 FOR UPDATE`, [productId]), 'Product')
      const details = { problems: l.problems ?? '', features: l.features, alternatives: l.alternatives ?? '', requirements: l.requirements ?? '', support: l.support ?? '' }
      await assertHidden(tx, productId, [l.name, l.summary, l.description, details.problems, ...details.features, details.alternatives, details.requirements, details.support, ...l.onboarding, ...l.industries, ...l.segments])
      if (l.trainingRequired && !(await tx.row(`SELECT 1 FROM core.courses WHERE product_id = $1 AND status = 'published'`, [productId]))) throw new RuleError('Publish a course for this product before making training compulsory')
      await tx.rows(
        `UPDATE core.products SET name = $2, summary = $3, description = $4, product_type = $5, industries = $6, segments = $7, countries = $8, details = $9, price_on_request = $10, max_discount_bps = $11, volume_breaks = $12,
           recruitment = $13, training_required = $14, allow_competing = $15, allow_sub_partners = $16, attribution = $17, onboarding = $18, sales_control = $19 WHERE id = $1`,
        [productId, l.name ?? p.name, l.summary ?? p.summary, l.description ?? p.description, l.productType, l.industries, l.segments, l.countries, toJson(details), l.priceOnRequest, l.maxDiscountBps, toJson(l.volumeBreaks),
          l.recruitment, l.trainingRequired, l.allowCompeting, l.allowSubPartners, l.attribution, l.onboarding, l.salesControl ?? p.sales_control])
      await recordEvent(tx, me, { type: 'product.edited', subject: ['product', productId], summary: `Product "${l.name ?? p.name}" edited`, details: { recruitment: l.recruitment, trainingRequired: l.trainingRequired, maxDiscountBps: l.maxDiscountBps } })
    })
  }

  async setImage(me: Actor, productId: string, u: Upload): Promise<void> {
    await this.db.system(async (tx) => {
      const id = await this.files.store(tx, u, { orgId: me.orgId, userId: me.userId, purpose: 'image', productId })
      await this.files.assertClean(tx, id, productId)
      await must(tx.row(`UPDATE core.products SET image_file_id = $2 WHERE id = $1 RETURNING id`, [productId, id]), 'Product')
    })
  }

  async addOption(me: Actor, productId: string, o: { name: string; description?: string; unitPrice: string; unitNet?: string; recurring: boolean }): Promise<void> {
    await this.db.system(async (tx) => {
      const p = await must(tx.row(`SELECT p.currency, p.billing, f.pricing_model FROM core.products p JOIN core.current_sources s ON s.product_id = p.id JOIN core.supplier_offers f ON f.id = s.offer_id WHERE p.id = $1`, [productId]), 'Product')
      if (o.recurring && p.billing === 'one_time') throw new RuleError('A one-time product cannot have repeating options')
      if (p.pricing_model === 'net' && !o.unitNet) throw new RuleError('Enter what the company receives for this option')
      const price = money(o.unitPrice, p.currency), net = p.pricing_model === 'net' ? money(o.unitNet!, p.currency) : null
      if (net !== null && net > price) throw new RuleError('The price must cover what the company receives')
      await assertHidden(tx, productId, [o.name, o.description])
      await tx.rows(`INSERT INTO core.product_options (product_id, name, description, unit_price_minor, unit_net_minor, recurring) VALUES ($1, $2, $3, $4, $5, $6)`, [productId, o.name, o.description ?? '', price, net, o.recurring])
      await recordEvent(tx, me, { type: 'product.option_added', subject: ['product', productId], summary: 'Product option added', details: { name: o.name } })
    })
  }
  async retireOption(optionId: string): Promise<void> { await must(this.db.system((tx) => tx.row(`UPDATE core.product_options SET active = false WHERE id = $1 RETURNING id`, [optionId])), 'Option') }

  async addExclusivity(me: Actor, productId: string, x: { partnerOrgId: string; country?: string; industry?: string; endsAt: string }): Promise<void> {
    if (!x.country && !x.industry) throw new RuleError('Choose a country, an industry, or both')
    await this.db.system(async (tx) => {
      await must(tx.row(`SELECT 1 FROM core.partnerships WHERE product_id = $1 AND partner_org_id = $2 AND status = 'approved'`, [productId, x.partnerOrgId]), 'Approved partner')
      const clash = await tx.row(`SELECT o.name FROM core.exclusivities e JOIN core.organizations o ON o.id = e.partner_org_id WHERE e.product_id = $1 AND e.partner_org_id <> $2 AND e.ends_at > $5 AND (e.country IS NULL OR $3::text IS NULL OR e.country = $3) AND (e.industry IS NULL OR $4::text IS NULL OR lower(e.industry) = lower($4))`, [productId, x.partnerOrgId, x.country ?? null, x.industry ?? null, this.clock.now()])
      if (clash) throw new RuleError(`${clash.name} already has exclusivity that overlaps with this`)
      await tx.rows(`INSERT INTO core.exclusivities (product_id, partner_org_id, country, industry, ends_at) VALUES ($1, $2, $3, $4, $5)`, [productId, x.partnerOrgId, x.country ?? null, x.industry ?? null, x.endsAt])
      await recordEvent(tx, me, { type: 'product.exclusivity_added', subject: ['product', productId], partnerOrgId: x.partnerOrgId, summary: 'Exclusivity granted', details: { ...x } })
    })
  }
  async endExclusivity(id: string): Promise<void> { await must(this.db.system((tx) => tx.row(`DELETE FROM core.exclusivities WHERE id = $1 RETURNING id`, [id])), 'Exclusivity') }

  async invitePartner(me: Actor, productId: string, partnerOrgId: string): Promise<void> {
    await this.db.system(async (tx) => {
      const p = await must(tx.row(`SELECT name FROM core.products WHERE id = $1 AND status = 'published'`, [productId]), 'Published product')
      await must(tx.row(`SELECT 1 FROM core.organizations WHERE id = $1 AND kind = 'partner' AND status = 'active'`, [partnerOrgId]), 'Partner')
      const added = await tx.row(`INSERT INTO core.partnerships (partner_org_id, product_id, agreement_version, status) SELECT $1, $2, max(version), 'invited' FROM core.agreements ON CONFLICT DO NOTHING RETURNING id`, [partnerOrgId, productId])
      if (!added) throw new RuleError('This partner already has an application or invitation for this product')
      await notify(tx, { orgId: partnerOrgId, action: 'catalogue', title: `You are invited to sell ${p.name}`, place: 'products', email: true })
      await recordEvent(tx, me, { type: 'partnership.invited', subject: ['partnership', added.id], partnerOrgId, summary: `Partner invited to sell "${p.name}"` })
    })
  }
  /** A company says whether it wants to work with an applicant. The platform decides. */
  async giveOpinion(me: Actor, partnershipId: string, opinion: 'yes' | 'no', note?: string): Promise<void> {
    await must(this.db.run({ as: 'supplier', orgId: me.orgId }, (tx) => tx.row(`SELECT id FROM supplier_api.partnerships WHERE id = $1`, [partnershipId])), 'Application')
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      await tx.rows(`UPDATE core.partnerships SET supplier_opinion = $2, supplier_note = $3 WHERE id = $1`, [partnershipId, opinion, note ?? null])
      await recordEvent(tx, me, { type: 'partnership.opinion', subject: ['partnership', partnershipId], supplierOrgId: me.orgId, summary: opinion === 'yes' ? 'Company welcomes the partner' : 'Company advises against the partner', details: { note } })
    })
  }
  /** Companies ask; the platform invites, so the company stays unnamed on platform-branded products. */
  async suggestPartner(me: Actor, productId: string, partnerOrgId: string): Promise<void> {
    const m = await must(this.db.run({ as: 'supplier', orgId: me.orgId }, (tx) => tx.row(`SELECT partner_name, product_name FROM supplier_api.matches WHERE product_id = $1 AND partner_org_id = $2`, [productId, partnerOrgId])), 'Partner')
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      await tx.rows(`INSERT INTO core.tasks (dedupe_key, kind, title, notes, due_at) VALUES ($1, 'invite_partner', $2, $3, $4) ON CONFLICT DO NOTHING`, [`suggest:${productId}:${partnerOrgId}`, `Invite ${m.partner_name} to sell ${m.product_name}`, `Asked for by ${me.orgName}`, new Date(this.clock.now().getTime() + 3 * 86_400_000)])
    })
  }

  async feature(me: Actor, productId: string, until: string | null): Promise<void> {
    await this.db.system(async (tx) => {
      const p = await must(tx.row(`UPDATE core.products SET featured_until = $2 WHERE id = $1 RETURNING name`, [productId, until]), 'Product')
      await recordEvent(tx, me, { type: 'product.featured', subject: ['product', productId], summary: until ? `"${p.name}" is featured` : `"${p.name}" is no longer featured`, details: { until } })
    })
  }

  async saveCategory(me: Actor, c: { id?: string; name: string; regulated: boolean; mustDisclose: boolean; active: boolean }): Promise<void> {
    await this.db.system(async (tx) => {
      const slug = c.name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      if (!slug) throw new RuleError('Give the category a name in Latin letters')
      if (c.id) {
        // Naming the company becomes compulsory for new listings only if no hidden product would break the rule.
        if (c.mustDisclose && (await tx.row(`SELECT 1 FROM core.products WHERE category_id = $1 AND brand_mode = 'platform' AND status = 'published'`, [c.id]))) throw new RuleError('Pause the platform-branded products in this category first')
        await must(tx.row(`UPDATE core.categories SET name = $2, regulated = $3, must_disclose_supplier = $4, active = $5 WHERE id = $1 RETURNING id`, [c.id, c.name, c.regulated, c.mustDisclose, c.active]), 'Category')
      } else if (!(await tx.row(`INSERT INTO core.categories (slug, name, regulated, must_disclose_supplier, active) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`, [slug, c.name, c.regulated, c.mustDisclose, c.active]))) throw new RuleError('This category already exists')
      await recordEvent(tx, me, { type: 'category.saved', subject: ['organization', me.orgId], summary: `Category "${c.name}" saved`, details: { ...c } })
    })
  }

  async addWorkflow(me: Actor, name: string, steps: Array<{ label: string; type: StageType; requires: string[] }>): Promise<{ key: string }> {
    const built = buildWorkflow(steps)
    if (built.errors.length) throw new RuleError(built.errors.join('; '))
    const key = `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`
    await this.db.system(async (tx) => {
      if (Object.values(WORKFLOW_TEMPLATES).some((w) => w.name === name) || !(await tx.row(`INSERT INTO core.workflow_templates (key, name, stages, created_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING key`, [key, name, toJson(built.stages), me.userId]))) throw new RuleError('A sales process with this name already exists')
      await recordEvent(tx, me, { type: 'workflow.created', subject: ['organization', me.orgId], summary: `Sales process "${name}" created` })
    })
    return { key }
  }
}
