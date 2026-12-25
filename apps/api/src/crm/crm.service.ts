import { randomBytes } from 'node:crypto'
import type { Row, Tx } from '@app/db'
import { addDays } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { LeadsService } from '../leads/leads.service.ts'
import { type Actor, Clock, closeTask, Db, must, notify, openTask, queueEmail, recordEvent, requireActive, RuleError } from '../shared/core.ts'

export interface ProspectInput {
  name: string; country: string; website?: string; regNo?: string; industry?: string; size?: string; city?: string
  requirement?: string; budget?: string; timeline?: string; origin?: string; productId?: string; notes?: string; ownerId?: string
}
export interface ContactInput { name: string; title?: string; email?: string; phone?: string; buyingRole: string; preferredChannel?: string; consent: boolean }
export interface EnquiryInput { companyName: string; country: string; website?: string; contactName: string; contactEmail: string; contactPhone?: string; message: string; wantsDemo: boolean; wantsQuote?: boolean }

/** A partner's own customer list, its referral links, and the enquiries they bring in. */
@Injectable()
export class CrmService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(LeadsService) private leads: LeadsService) {}

  // Prospects -------------------------------------------------------------------------
  async saveProspect(me: Actor, p: ProspectInput, id?: string): Promise<{ id: string }> {
    return this.db.system(async (tx) => {
      await requireActive(tx, me)
      if (p.ownerId) await must(tx.row(`SELECT 1 FROM core.memberships WHERE org_id = $1 AND user_id = $2`, [me.orgId, p.ownerId]), 'Team member')
      if (p.productId) await this.assertSells(tx, me, p.productId)
      const v = [me.orgId, p.ownerId ?? me.userId, p.name, p.country, p.website ?? null, p.regNo ?? null, p.industry ?? null, p.size ?? null, p.city ?? null, p.requirement ?? '', p.budget ?? null, p.timeline ?? null, p.origin ?? null, p.productId ?? null, p.notes ?? '']
      return id
        ? must(tx.row<{ id: string }>(`UPDATE core.prospects SET owner_user_id = $2, name = $3, country = $4, website = $5, reg_no = $6, industry = $7, size = $8, city = $9, requirement = $10, budget = $11, timeline = $12, origin = $13, product_id = $14, notes = $15 WHERE id = $16 AND partner_org_id = $1 RETURNING id`, [...v, id]), 'Customer')
        : must(tx.row<{ id: string }>(`INSERT INTO core.prospects (partner_org_id, owner_user_id, name, country, website, reg_no, industry, size, city, requirement, budget, timeline, origin, product_id, notes, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`, [...v, this.clock.now()]), 'Customer')
    })
  }
  /** Adds a list at once, skipping names already in the partner's list. */
  async importProspects(me: Actor, list: ProspectInput[]): Promise<{ added: number; skipped: number }> {
    return this.db.system(async (tx) => {
      await requireActive(tx, me)
      let added = 0
      for (const p of list) {
        const row = await tx.row(`INSERT INTO core.prospects (partner_org_id, owner_user_id, name, country, website, industry, requirement, origin, created_at) SELECT $1, $2, $3, $4, $5, $6, $7, 'Imported', $8 WHERE NOT EXISTS (SELECT 1 FROM core.prospects WHERE partner_org_id = $1 AND lower(name) = lower($3) AND country = $4) RETURNING id`,
          [me.orgId, me.userId, p.name, p.country, p.website ?? null, p.industry ?? null, p.requirement ?? '', this.clock.now()])
        if (row) added++
      }
      return { added, skipped: list.length - added }
    })
  }
  async setProspectStatus(me: Actor, id: string, status: string): Promise<void> {
    await must(this.db.system((tx) => tx.row(`UPDATE core.prospects SET status = $3 WHERE id = $1 AND partner_org_id = $2 RETURNING id`, [id, me.orgId, status])), 'Customer')
  }
  async saveContact(me: Actor, prospectId: string, c: ContactInput, id?: string): Promise<void> {
    await this.db.system(async (tx) => {
      await must(tx.row(`SELECT 1 FROM core.prospects WHERE id = $1 AND partner_org_id = $2`, [prospectId, me.orgId]), 'Customer')
      const v = [prospectId, c.name, c.title ?? null, c.email ?? null, c.phone ?? null, c.buyingRole, c.preferredChannel ?? null, c.consent, c.consent ? this.clock.now() : null]
      if (id) await must(tx.row(`UPDATE core.prospect_contacts SET name = $2, title = $3, email = $4, phone = $5, buying_role = $6, preferred_channel = $7, consent = $8, consent_at = CASE WHEN $8 THEN coalesce(consent_at, $9) END WHERE id = $10 AND prospect_id = $1 RETURNING id`, [...v, id]), 'Contact')
      else await tx.rows(`INSERT INTO core.prospect_contacts (prospect_id, name, title, email, phone, buying_role, preferred_channel, consent, consent_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, v)
    })
  }
  async removeContact(me: Actor, id: string): Promise<void> {
    await must(this.db.system((tx) => tx.row(`DELETE FROM core.prospect_contacts c USING core.prospects p WHERE c.id = $1 AND p.id = c.prospect_id AND p.partner_org_id = $2 RETURNING c.id`, [id, me.orgId])), 'Contact')
  }

  // Referral links ----------------------------------------------------------------------
  async createLink(me: Actor, l: { productId: string; campaign: string; headline?: string; message?: string }): Promise<{ code: string }> {
    return this.db.system(async (tx) => {
      await requireActive(tx, me)
      await this.assertSells(tx, me, l.productId)
      const code = randomBytes(6).toString('base64url').replace(/[-_]/g, 'x')
      await tx.rows(`INSERT INTO core.referral_links (code, partner_org_id, product_id, campaign, headline, message, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [code, me.orgId, l.productId, l.campaign, l.headline ?? null, l.message ?? null, this.clock.now()])
      return { code }
    })
  }
  async setLink(me: Actor, id: string, active: boolean): Promise<void> {
    await must(this.db.system((tx) => tx.row(`UPDATE core.referral_links SET active = $3 WHERE id = $1 AND partner_org_id = $2 RETURNING id`, [id, me.orgId, active])), 'Link')
  }
  private async assertSells(tx: Tx, me: Actor, productId: string): Promise<void> {
    if (!(await tx.row(`SELECT 1 FROM core.partnerships ps JOIN core.products p ON p.id = ps.product_id WHERE ps.product_id = $1 AND ps.partner_org_id = $2 AND ps.status = 'approved' AND p.status = 'published'`, [productId, me.orgId]))) throw new RuleError('You need approval to sell this product first')
  }

  // Enquiries ---------------------------------------------------------------------------
  /** Counts a visit to a referral page. Only daily totals are kept, nothing about the visitor. */
  async visited(code: string): Promise<void> {
    await this.db.system((tx) => tx.rows(`INSERT INTO core.link_visits (link_id, day, visits) SELECT id, $2, 1 FROM core.referral_links WHERE code = $1 AND active ON CONFLICT (link_id, day) DO UPDATE SET visits = core.link_visits.visits + 1`, [code, this.clock.now()]))
  }
  /** Someone asked about a product. Through a referral page it goes straight to that partner; otherwise the platform picks one. */
  async enquire(slug: string, e: EnquiryInput, from: { code?: string; customerId?: string; partnerOrgId?: string; accountId?: string } = {}): Promise<{ ref: string }> {
    return this.db.system(async (tx) => {
      const p = await must(tx.row(`SELECT id, name FROM core.products WHERE slug = $1 AND status = 'published'`, [slug]), 'Product')
      // A customer who came through a partner's link stays with that partner for every product the partner sells.
      const account = from.accountId ? await tx.row(`SELECT referral_link_id AS id, referred_partner_id AS partner_org_id FROM core.organizations WHERE id = $1 AND referred_partner_id IS NOT NULL`, [from.accountId]) : undefined
      const link = account ?? (from.code ? await tx.row(`SELECT id, partner_org_id FROM core.referral_links WHERE code = $1 AND active`, [from.code]) : undefined)
      const wanted = link?.partner_org_id ?? from.partnerOrgId
      // A partner who may no longer sell this product does not receive the enquiry.
      const partner = wanted ? await tx.row(`SELECT o.id, o.name FROM core.organizations o JOIN core.partnerships ps ON ps.partner_org_id = o.id AND ps.product_id = $2 AND ps.status = 'approved' WHERE o.id = $1 AND o.status = 'active'`, [wanted, p.id]) : undefined
      const row = await must(tx.row(`INSERT INTO core.enquiries (product_id, link_id, referred_by_customer_id, company_name, country, website, contact_name, contact_email, contact_phone, message, wants_demo, created_at, wants_quote) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
        [p.id, link?.id ?? null, from.customerId ?? null, e.companyName, e.country, e.website ?? null, e.contactName, e.contactEmail, e.contactPhone ?? null, e.message, e.wantsDemo, this.clock.now(), e.wantsQuote ?? false]), 'Enquiry')
      if (partner) await this.give(tx, row, partner.id, p.name)
      else await openTask(tx, { key: `enquiry:${row.id}`, kind: 'assign_enquiry', title: `Answer ${row.ref}, or choose a partner for it (${p.name}, ${e.country})`, dueAt: addDays(this.clock.now(), 1) })
      const { name: platform } = await must(tx.row(`SELECT name FROM core.organizations WHERE kind = 'platform'`), 'Platform')
      await queueEmail(tx, { to: e.contactEmail, template: 'enquiry', values: { name: e.contactName, product: p.name, ref: row.ref, partner: partner?.name ?? platform } })
      await recordEvent(tx, 'customer', { type: 'enquiry.received', subject: ['enquiry', row.id], partnerOrgId: partner?.id, summary: `Enquiry ${row.ref} received` })
      return { ref: row.ref }
    })
  }
  async assignEnquiry(me: Actor, id: string, partnerOrgId: string): Promise<void> {
    await this.db.system(async (tx) => {
      const e = await must(tx.row(`SELECT e.*, p.name AS product_name FROM core.enquiries e JOIN core.products p ON p.id = e.product_id WHERE e.id = $1 FOR UPDATE OF e`, [id]), 'Enquiry')
      if (e.partner_org_id) throw new RuleError('This enquiry already has a partner')
      if (!(await tx.row(`SELECT 1 FROM core.partnerships ps JOIN core.organizations o ON o.id = ps.partner_org_id WHERE ps.product_id = $1 AND ps.partner_org_id = $2 AND ps.status = 'approved' AND o.status = 'active'`, [e.product_id, partnerOrgId]))) throw new RuleError('Choose a partner who may sell this product')
      await this.give(tx, e, partnerOrgId, e.product_name)
      await closeTask(tx, `enquiry:${id}`)
      await recordEvent(tx, me, { type: 'enquiry.assigned', subject: ['enquiry', id], partnerOrgId, summary: `Enquiry ${e.ref} given to a partner` })
    })
  }
  /** The desk answers this enquiry itself. Opens a deal unless the customer looks like one a partner already registered. */
  async sellDirect(me: Actor, id: string): Promise<{ leadId: string; dealId?: string; place: string }> {
    const e = await must(this.db.system((tx) => tx.row(`SELECT * FROM core.enquiries WHERE id = $1`, [id])), 'Enquiry')
    if (e.partner_org_id) throw new RuleError('This enquiry is already being handled')
    return this.leads.sellDirect(me, {
      productId: e.product_id, enquiryId: id, companyName: e.company_name, country: e.country, website: e.website ?? undefined, contactName: e.contact_name, contactEmail: e.contact_email, contactPhone: e.contact_phone ?? undefined, requirement: e.message, consent: true, origin: 'Enquiry',
    })
  }
  private async give(tx: Tx, e: Row, partnerOrgId: string, product: string): Promise<void> {
    const p = await must(tx.row(`INSERT INTO core.prospects (partner_org_id, name, country, website, requirement, origin, product_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [partnerOrgId, e.company_name, e.country, e.website, e.message, e.link_id ? 'Referral link' : e.referred_by_customer_id ? 'Customer recommendation' : 'Platform enquiry', e.product_id, this.clock.now()]), 'Customer')
    await tx.rows(`INSERT INTO core.prospect_contacts (prospect_id, name, email, phone, consent, consent_at) VALUES ($1, $2, $3, $4, true, $5)`, [p.id, e.contact_name, e.contact_email, e.contact_phone, this.clock.now()])
    await tx.rows(`UPDATE core.enquiries SET partner_org_id = $2, prospect_id = $3 WHERE id = $1`, [e.id, partnerOrgId, p.id])
    await notify(tx, { orgId: partnerOrgId, action: 'leads', title: `New enquiry about ${product} from ${e.company_name}${e.wants_demo ? ', asking for a demo' : e.wants_quote ? ', asking for a quote' : ''}`, place: 'prospects', email: true })
  }
}
