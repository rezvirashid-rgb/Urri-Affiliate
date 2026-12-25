import { assertQualified, hasQualifiedSeller } from '../shared/qualify.ts'
import { randomBytes } from 'node:crypto'
import type { Row, Tx } from '@app/db'
import { addDays, screenText } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { hiddenNames } from '../catalogue/catalogue.service.ts'
import { ConversationsService } from '../conversations/conversations.service.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { type Actor, Clock, closeTask, Db, must, notify, openTask, queueEmail, recordEvent, requireActive, RuleError, notifyDesk } from '../shared/core.ts'
import { badCode } from '../support/fraud.service.ts'

export interface ProspectInput {
  name: string; country: string; website?: string; regNo?: string; industry?: string; size?: string; city?: string
  requirement?: string; budget?: string; timeline?: string; origin?: string; productId?: string; notes?: string; ownerId?: string
}
export interface ContactInput { name: string; title?: string; email?: string; phone?: string; buyingRole: string; preferredChannel?: string; consent: boolean }
export interface EnquiryInput { companyName: string; country: string; website?: string; contactName: string; contactEmail: string; contactPhone?: string; message: string; wantsDemo: boolean; referralCode?: string; wantsQuote?: boolean }
interface LinkInput { productId: string; campaign: string; headline?: string; message?: string; channel?: string; endsOn?: string }
/** Where an enquiry came from. `quiet`: another email already tells the customer. */
export interface EnquirySource { code?: string; customerId?: string; partnerOrgId?: string; accountId?: string; conversationId?: string; quiet?: boolean }

/** A partner's own customer list, its referral links, and the enquiries they bring in. */
@Injectable()
export class CrmService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(LeadsService) private leads: LeadsService, @Inject(ConversationsService) private talks: ConversationsService) {}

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
  async createLink(me: Actor, l: LinkInput): Promise<{ code: string }> { return { code: (await this.db.system((tx) => this.addLink(tx, me, l))).code } }
  async addLink(tx: Tx, me: Actor, l: LinkInput): Promise<{ id: string; code: string }> {
    await requireActive(tx, me)
    await this.assertSells(tx, me, l.productId)
    const code = randomBytes(6).toString('base64url').replace(/[-_]/g, 'x')
    return must(tx.row(`INSERT INTO core.referral_links (code, partner_org_id, product_id, campaign, headline, message, created_at, user_id, channel, ends_on) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, code`, [code, me.orgId, l.productId, l.campaign, l.headline ?? null, l.message ?? null, this.clock.now(), me.userId, l.channel ?? null, l.endsOn ?? null]), 'Link') as Promise<{ id: string; code: string }>
  }
  async setLink(me: Actor, id: string, active: boolean): Promise<void> {
    await must(this.db.system((tx) => tx.row(`UPDATE core.referral_links SET active = $3 WHERE id = $1 AND partner_org_id = $2 RETURNING id`, [id, me.orgId, active])), 'Link')
  }
  private async assertSells(tx: Tx, me: Actor, productId: string): Promise<void> {
    if (!(await tx.row(`SELECT 1 FROM core.partnerships ps JOIN core.products p ON p.id = ps.product_id WHERE ps.product_id = $1 AND ps.partner_org_id = $2 AND ps.status = 'approved' AND p.status = 'published'`, [productId, me.orgId]))) throw new RuleError('You need approval to sell this product first')
    if (!(await tx.row(`SELECT 1 FROM core.products WHERE id = $1 AND availability = 'active'`, [productId]))) throw new RuleError('This product is not available for new referrals right now')
    if (!(await tx.row(`SELECT 1 WHERE core.team_allows($1, $2, $3)`, [me.orgId, me.userId, productId]))) throw new RuleError('Your team does not promote this product')
    await assertQualified(tx, me.userId, me.orgId, productId, this.clock.now())
  }

  // Enquiries ---------------------------------------------------------------------------
  /** Counts a visit to a referral page. Only daily totals are kept, nothing about the visitor. */
  async visited(code: string): Promise<void> {
    await this.db.system(async (tx) => {
      const now = this.clock.now()
      const known = await tx.row(`INSERT INTO core.link_visits (link_id, day, visits) SELECT id, $2, 1 FROM core.referral_links WHERE code = $1 AND active AND (ends_on IS NULL OR ends_on >= $2::date) ON CONFLICT (link_id, day) DO UPDATE SET visits = core.link_visits.visits + 1 RETURNING link_id`, [code, now])
      if (!known) {
        await tx.rows(`INSERT INTO core.link_visits (link_id, day, visits, late) SELECT id, $2, 0, 1 FROM core.referral_links WHERE code = $1 ON CONFLICT (link_id, day) DO UPDATE SET late = core.link_visits.late + 1`, [code, now])
        await badCode(tx, code, now)
      }
    })
  }
  /** Someone asked about a product. Through a referral page it goes straight to that partner; otherwise the platform picks one. */
  enquire(slug: string, e: EnquiryInput, from: EnquirySource = {}): Promise<{ ref: string; id: string }> { return this.db.system((tx) => this.receive(tx, slug, e, from)) }
  async receive(tx: Tx, slug: string, e: EnquiryInput, from: EnquirySource): Promise<{ ref: string; id: string; productId: string; partnerOrgId?: string }> {
    const p = await must(tx.row(`SELECT id, name, availability FROM core.products WHERE slug = $1 AND status = 'published'`, [slug]), 'Product')
    if (p.availability !== 'active') throw new RuleError(`${p.name} is not available for new enquiries right now`)
    // A customer who came through a partner's link stays with that partner for every product the partner sells.
    const account = from.accountId ? await tx.row(`SELECT referral_link_id AS id, referred_partner_id AS partner_org_id FROM core.organizations WHERE id = $1 AND referred_partner_id IS NOT NULL`, [from.accountId]) : undefined
    const link = account ?? (from.code ? await tx.row(`SELECT id, partner_org_id, user_id FROM core.referral_links WHERE code = $1 AND active AND (ends_on IS NULL OR ends_on >= $2::date)`, [from.code, this.clock.now()]) : undefined)
    // One referral has one code. A link the visitor came through wins over a code they type.
    const typed = !link && e.referralCode ? await tx.row(`SELECT c.code, c.org_id AS partner_org_id, c.user_id FROM core.referral_codes c WHERE c.code = upper($1) AND (c.user_id IS NULL OR EXISTS (SELECT 1 FROM core.memberships m WHERE m.org_id = c.org_id AND m.user_id = c.user_id AND m.status = 'active'))`, [e.referralCode.trim()]) : undefined
    if (!link && e.referralCode && !typed) await this.db.system((other) => badCode(other, e.referralCode!.trim(), this.clock.now()))
    if (!link && e.referralCode && !typed) throw new RuleError('That referral code is not valid. Check it, or leave the field empty.')
    const wanted = link?.partner_org_id ?? typed?.partner_org_id ?? from.partnerOrgId
    // A partner who may no longer sell this product does not receive the enquiry.
    const partner = wanted ? await tx.row(`SELECT o.id, o.name FROM core.organizations o JOIN core.partnerships ps ON ps.partner_org_id = o.id AND ps.product_id = $2 AND ps.status = 'approved' WHERE o.id = $1 AND o.status = 'active'`, [wanted, p.id]) : undefined
    const row = await must(tx.row(`INSERT INTO core.enquiries (product_id, link_id, referred_by_customer_id, company_name, country, website, contact_name, contact_email, contact_phone, message, wants_demo, created_at, wants_quote, referral_code) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
      [p.id, link?.id ?? null, from.customerId ?? null, e.companyName, e.country, e.website ?? null, e.contactName, e.contactEmail, e.contactPhone ?? null, e.message, e.wantsDemo, this.clock.now(), e.wantsQuote ?? false, typed?.code ?? null]), 'Enquiry')
    // Someone who wrote by email is already in a conversation. Everyone else starts one with this question.
    if (from.conversationId) await must(tx.row(`UPDATE core.conversations SET enquiry_id = $2, product_id = $3, subject = $4, contact_name = $5 WHERE id = $1 AND enquiry_id IS NULL RETURNING id`, [from.conversationId, row.id, p.id, `${p.name} (${row.ref})`, e.contactName]), 'Conversation')
    else {
      const user = from.accountId ? await tx.row(`SELECT id FROM core.users WHERE email = $1`, [e.contactEmail]) : undefined
      const talk = await this.talks.open(tx, { kind: 'customer', subject: `${p.name} (${row.ref})`, productId: p.id, enquiryId: row.id, contactName: e.contactName, contactEmail: e.contactEmail })
      // A recommendation is not the contact person's own text.
      if (!from.customerId) await this.talks.add(tx, { kind: 'customer', name: e.contactName, email: e.contactEmail, userId: user?.id, orgId: from.accountId }, talk, e.message, { quiet: true })
    }
    if (partner) await this.give(tx, row, partner.id, p.name, partner.id === wanted ? link?.user_id ?? typed?.user_id : undefined)
    else await openTask(tx, { key: `enquiry:${row.id}`, kind: 'assign_enquiry', title: `Answer ${row.ref}, or choose a partner for it (${p.name}, ${e.country})`, dueAt: addDays(this.clock.now(), 1) })
    const { name: platform } = await must(tx.row(`SELECT name FROM core.organizations WHERE kind = 'platform'`), 'Platform')
    if (!from.conversationId && !from.quiet) await queueEmail(tx, { to: e.contactEmail, template: 'enquiry', values: { name: e.contactName, product: p.name, ref: row.ref, partner: partner?.name ?? platform } })
    await recordEvent(tx, 'customer', { type: 'enquiry.received', subject: ['enquiry', row.id], partnerOrgId: partner?.id, summary: `Enquiry ${row.ref} received` })
    return { ref: row.ref, id: row.id, productId: p.id, partnerOrgId: partner?.id }
  }
  /** Someone wrote by email without saying which product. The desk fills in the rest, and it becomes an enquiry like any other. */
  async enquiryFromMail(conversationId: string, e: { product: string; companyName: string; country: string; contactName: string }): Promise<{ ref: string; id: string }> {
    const c = await must(this.db.system((tx) => tx.row(`SELECT c.*, (SELECT m.body FROM core.messages m WHERE m.conversation_id = c.id AND m.sender_kind = 'customer' ORDER BY m.created_at, m.seq LIMIT 1) AS message, (SELECT a.org_id FROM core.account_emails a JOIN core.organizations o ON o.id = a.org_id AND o.kind = 'customer' WHERE a.email = c.contact_email) AS account_id FROM core.conversations c WHERE c.id = $1 AND c.kind = 'customer'`, [conversationId])), 'Conversation')
    if (c.enquiry_id || c.opportunity_id) throw new RuleError('This conversation already belongs to an enquiry or a deal')
    return this.enquire(e.product, { companyName: e.companyName, country: e.country, contactName: e.contactName, contactEmail: c.contact_email, message: c.message ?? c.subject, wantsDemo: false }, { accountId: c.account_id ?? undefined, conversationId })
  }
  async assignEnquiry(me: Actor, id: string, partnerOrgId: string): Promise<void> {
    await this.db.system(async (tx) => {
      const e = await must(tx.row(`SELECT e.*, p.name AS product_name FROM core.enquiries e JOIN core.products p ON p.id = e.product_id WHERE e.id = $1 FOR UPDATE OF e`, [id]), 'Enquiry')
      if (e.partner_org_id) throw new RuleError('This enquiry already has a partner')
      if (!(await tx.row(`SELECT 1 FROM core.partnerships ps JOIN core.organizations o ON o.id = ps.partner_org_id WHERE ps.product_id = $1 AND ps.partner_org_id = $2 AND ps.status = 'approved' AND o.status = 'active'`, [e.product_id, partnerOrgId]))) throw new RuleError('Choose a partner who may sell this product')
      if (!(await hasQualifiedSeller(tx, partnerOrgId, e.product_id, this.clock.now()))) throw new RuleError('Nobody at this partner has finished the training for this product')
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
  private async give(tx: Tx, e: Row, partnerOrgId: string, product: string, memberId?: string): Promise<void> {
    // A question that names the hidden supplier waits for the desk, here as well as in the conversation.
    const named = screenText(e.message, { supplierIdentifiers: await hiddenNames(tx, e.product_id) }).some((f) => f.kind === 'supplier_name')
    const need = named ? 'Our team is checking this question. You will see it under Messages.' : e.message, now = this.clock.now()
    // Someone who asks again, or books after asking, stays one customer in the partner's list.
    const known = await tx.row(`SELECT p.id, p.requirement, c.id AS contact_id FROM core.prospects p JOIN core.prospect_contacts c ON c.prospect_id = p.id WHERE p.partner_org_id = $1 AND lower(c.email) = lower($2) ORDER BY p.created_at DESC LIMIT 1 FOR UPDATE OF p`, [partnerOrgId, e.contact_email])
    const p = known ?? await must(tx.row(`INSERT INTO core.prospects (partner_org_id, name, country, website, requirement, origin, product_id, created_at, owner_user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [partnerOrgId, e.company_name, e.country, e.website, need, e.link_id ? 'Referral link' : e.referral_code ? 'Referral code' : e.referred_by_customer_id ? 'Customer recommendation' : 'Platform enquiry', e.product_id, now, memberId ?? null]), 'Customer')
    if (known) {
      const all = known.requirement.includes(need) ? known.requirement : [known.requirement, need].filter(Boolean).join('\n\n')
      await tx.rows(`UPDATE core.prospects SET requirement = $2, product_id = coalesce(product_id, $3), status = CASE status WHEN 'not_now' THEN 'new' ELSE status END WHERE id = $1`, [p.id, all, e.product_id])
      await tx.rows(`UPDATE core.prospect_contacts SET phone = coalesce(phone, $2), consent = true, consent_at = CASE WHEN consent THEN consent_at ELSE $3 END WHERE id = $1`, [known.contact_id, e.contact_phone, now])
    } else await tx.rows(`INSERT INTO core.prospect_contacts (prospect_id, name, email, phone, consent, consent_at) VALUES ($1, $2, $3, $4, true, $5)`, [p.id, e.contact_name, e.contact_email, e.contact_phone, now])
    await tx.rows(`UPDATE core.enquiries SET partner_org_id = $2, prospect_id = $3 WHERE id = $1`, [e.id, partnerOrgId, p.id])
    if (!(await hasQualifiedSeller(tx, partnerOrgId, e.product_id, now))) await notifyDesk(tx, { title: `Enquiry ${e.ref} about ${product}: the partner has not finished the training yet. You can answer meanwhile.`, place: 'enquiries' })
    for (const t of ['conversations', 'demos']) await tx.rows(`UPDATE core.${t} SET partner_org_id = $2 WHERE enquiry_id = $1`, [e.id, partnerOrgId])
    await notify(tx, { orgId: partnerOrgId, action: 'leads', title: `New enquiry about ${product} from ${e.company_name}${e.wants_demo ? ', asking for a demo' : e.wants_quote ? ', asking for a quote' : ''}`, place: 'prospects', email: true })
  }
}
