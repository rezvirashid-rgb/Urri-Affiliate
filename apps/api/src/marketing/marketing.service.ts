import type { Tx } from '@app/db'
import { screenText } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { assertHidden, hiddenNames } from '../catalogue/catalogue.service.ts'
import { CrmService } from '../crm/crm.service.ts'
import { FilesService, type Upload } from '../files/files.service.ts'
import { type Actor, Clock, Db, must, requireActive, RuleError } from '../shared/core.ts'

export const FORMATS = ['square', 'story', 'landscape', 'a4'] as const
export const LAYOUTS = ['statement', 'picture', 'frame'] as const
export interface Words { headline: string; body?: string; action?: string; caption?: string }
export interface Brand { colour: string; contact?: string; logo?: Upload; noLogo?: boolean }
export interface Template extends Words { name: string; productId?: string; format: (typeof FORMATS)[number]; layout: (typeof LAYOUTS)[number]; colour: string; picture?: Upload }
export interface DesignEdit extends Words { format: (typeof FORMATS)[number]; coBranded: boolean }

/** Templates belong to the platform. A partner changes words, size and whose name is on it, never the brand parts. */
@Injectable()
export class MarketingService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(FilesService) private files: FilesService, @Inject(CrmService) private crm: CrmService) {}

  async saveBrand(me: Actor, b: Brand): Promise<void> {
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      const names = await hiddenNames(tx, null)
      if (me.kind === 'platform') await assertHidden(tx, null, [b.contact])
      else if (this.names(b.contact, names)) throw new RuleError('Please change the contact line. It holds a name that cannot be used here.')
      const logo = b.logo ? await this.files.store(tx, b.logo, { orgId: me.orgId, userId: me.userId, purpose: 'image' }) : null
      await tx.rows(`INSERT INTO core.brand_kits (org_id, colour, contact, logo_file_id) VALUES ($1, $2, $3, $4)
        ON CONFLICT (org_id) DO UPDATE SET colour = excluded.colour, contact = excluded.contact, logo_file_id = CASE WHEN $5 THEN NULL ELSE coalesce(excluded.logo_file_id, core.brand_kits.logo_file_id) END`, [me.orgId, b.colour, b.contact ?? null, logo, Boolean(b.noLogo && !logo)])
    })
  }

  async saveTemplate(me: Actor, t: Template, id?: string): Promise<{ id: string }> {
    return this.db.system(async (tx) => {
      await requireActive(tx, me)
      if (t.productId) await must(tx.row(`SELECT 1 FROM core.products WHERE id = $1`, [t.productId]), 'Product')
      await assertHidden(tx, t.productId ?? null, [t.name, t.headline, t.body, t.action, t.caption])
      const picture = t.picture ? await this.files.store(tx, t.picture, { orgId: me.orgId, userId: me.userId, purpose: 'image', productId: t.productId }) : null
      if (picture) await this.files.assertClean(tx, picture, t.productId ?? null)
      const values = [t.name, t.productId ?? null, t.format, t.layout, t.colour, picture, t.headline, t.body ?? '', t.action ?? '', t.caption ?? '']
      if (id) return must(tx.row(`UPDATE core.design_templates SET name = $1, product_id = $2, format = $3, layout = $4, colour = $5, picture_file_id = coalesce($6, picture_file_id), headline = $7, body = $8, action = $9, caption = $10 WHERE id = $11 AND status = 'published' RETURNING id`, [...values, id]), 'Template') as Promise<{ id: string }>
      return must(tx.row(`INSERT INTO core.design_templates (name, product_id, format, layout, colour, picture_file_id, headline, body, action, caption, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`, [...values, this.clock.now()]), 'Template') as Promise<{ id: string }>
    })
  }
  /** Partners keep what they already made from it. */
  async retireTemplate(id: string): Promise<void> { await must(this.db.system((tx) => tx.row(`UPDATE core.design_templates SET status = 'retired' WHERE id = $1 AND status = 'published' RETURNING id`, [id])), 'Template') }

  /** Starts a piece from a template, with a link of its own so its results can be counted. */
  async createDesign(me: Actor, d: { templateId: string; productId?: string; campaign: string }): Promise<{ id: string }> {
    const t = await must(this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => tx.row(`SELECT * FROM partner_api.design_templates WHERE id = $1`, [d.templateId])), 'Template')
    const productId = t.product_id ?? d.productId
    if (!productId) throw new RuleError('Choose a product')
    return this.db.system(async (tx) => {
      await this.assertClean(tx, productId, [d.campaign])
      const link = await this.crm.addLink(tx, me, { productId, campaign: d.campaign })
      const p = await must(tx.row(`SELECT name, summary FROM core.products WHERE id = $1`, [productId]), 'Product')
      const fill = (s: string, max: number) => s.replaceAll('{product}', p.name).replaceAll('{summary}', p.summary).slice(0, max)
      return must(tx.row(`INSERT INTO core.designs (partner_org_id, created_by, template_id, link_id, format, headline, body, action, caption, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) RETURNING id`,
        [me.orgId, me.userId, t.id, link.id, t.format, fill(t.headline, 90), fill(t.body, 240), fill(t.action, 40), fill(t.caption, 2200), this.clock.now()]), 'Design') as Promise<{ id: string }>
    })
  }
  async saveDesign(me: Actor, id: string, d: DesignEdit): Promise<void> {
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      const own = await must(tx.row(`SELECT l.id AS link_id, l.product_id FROM core.designs d JOIN core.referral_links l ON l.id = d.link_id WHERE d.id = $1 AND d.partner_org_id = $2`, [id, me.orgId]), 'Design')
      await this.assertClean(tx, own.product_id, [d.headline, d.body, d.action, d.caption])
      await tx.rows(`UPDATE core.designs SET headline = $2, body = $3, action = $4, caption = $5, format = $6, co_branded = $7, updated_at = $8 WHERE id = $1`, [id, d.headline, d.body ?? '', d.action ?? '', d.caption ?? '', d.format, d.coBranded, this.clock.now()])
      // Whoever follows the link reads the same promise as on the picture.
      await tx.rows(`UPDATE core.referral_links SET headline = $2 WHERE id = $1`, [own.link_id, d.headline])
    })
  }
  private names(text: string | undefined, names: string[]): boolean { return Boolean(text && names.length && screenText(text, { supplierIdentifiers: names }).some((f) => f.kind === 'supplier_name')) }
  /** The refusal does not repeat the word, so nobody learns a supplier's name by trying. */
  private async assertClean(tx: Tx, productId: string, texts: Array<string | undefined>): Promise<void> {
    const names = await hiddenNames(tx, productId)
    if (texts.some((t) => this.names(t, names))) throw new RuleError('Please use only the product name here. Another company name in this text cannot be published.')
  }
}
