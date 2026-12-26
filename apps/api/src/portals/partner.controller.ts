import type { Action } from '@app/domain'
import { QualificationService } from '../catalogue/qualification.service.ts'
import { GrowthService } from '../account/growth.service.ts'
import { OrganizationService } from '../account/organization.service.ts'
import type { Tx } from '@app/db'
import { Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common'
import { addDays, memberShare, type MemberRule, monthToDate, parseMoney, periodBefore, tierRate } from '@app/domain'
import { SharesService } from '../account/shares.service.ts'
import { AccountsService } from '../customers/accounts.service.ts'
import { z } from 'zod'
import { CatalogueService } from '../catalogue/catalogue.service.ts'
import { EnablementService } from '../catalogue/enablement.service.ts'
import { filterChoices, PartnerSearch, searchProducts } from '../catalogue/search.ts'
import { ConversationsService } from '../conversations/conversations.service.ts'
import { CrmService } from '../crm/crm.service.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { PipelineService } from '../pipeline/pipeline.service.ts'
import { type Actor, Clock, Db, must } from '../shared/core.ts'
import { amount, Audience, bps, Can, country, day, email, Id, Input, Me, optionalText, Query, text, uuid, like } from '../shared/http.ts'

export const Stage = z.object({ to: text(60), evidence: z.record(z.string(), z.string().max(2000)).default({}), exceptionReason: optionalText(500) })
export const Activity = z.object({ kind: z.enum(['call', 'email', 'whatsapp', 'meeting', 'demo', 'visit', 'proposal', 'feedback', 'negotiation', 'objection', 'note']), summary: text(), nextStep: optionalText(500), occurredAt: z.iso.datetime({ offset: true }).optional() })
export const Message = z.object({ body: text(5000) })
/** `team` stays between the partner and the desk. */
export const DealMessage = Message.extend({ to: z.enum(['customer', 'team']).default('team') })
const NewRule = z.object({
  userId: uuid.optional(), forLeader: z.boolean().default(false), kind: z.enum(['percent', 'fixed', 'tiered']), shareBps: bps.optional(), amount: amount.optional(), currency: z.string().length(3).optional(), startsOn: day,
  basis: z.enum(['wins', 'revenue']).optional(), tier1From: optionalText(20), tier1Bps: bps.optional(), tier2From: optionalText(20), tier2Bps: bps.optional(),
})
const Apply = z.object({ agreementVersion: z.number().int(), pitch: optionalText() })
export const Lead = z.object({
  productId: uuid, companyName: text(200), country, website: optionalText(200), regNo: optionalText(60), contactName: text(120),
  contactEmail: email, contactPhone: optionalText(40), requirement: text(), expectedValue: amount.optional(), consent: z.boolean(),
  industry: optionalText(60), companySize: optionalText(40), origin: optionalText(80), expectedClose: day.optional(), notes: optionalText(), prospectId: uuid.optional(), channels: z.array(z.enum(['email', 'phone', 'whatsapp'])).max(3).optional(),
})
const Prospect = z.object({
  name: text(200), country, website: optionalText(200), regNo: optionalText(60), industry: optionalText(60), size: optionalText(40), city: optionalText(80), requirement: optionalText(), budget: optionalText(80), timeline: optionalText(80),
  origin: optionalText(80), productId: uuid.optional(), notes: optionalText(), ownerId: uuid.optional(),
})
const Contact = z.object({
  id: uuid.optional(), name: text(120), title: optionalText(120), email: email.optional(), phone: optionalText(40), buyingRole: z.enum(['decision_maker', 'influencer', 'technical', 'finance', 'user', 'unknown']).default('unknown'),
  preferredChannel: z.enum(['email', 'phone', 'whatsapp', 'meeting']).optional(), consent: z.boolean().default(false),
})
const ReferralLink = z.object({ productId: uuid, campaign: text(80), headline: optionalText(120), message: optionalText(500), channel: optionalText(40), endsOn: day.optional() })

/** Reads run as the app_partner database role, which can only open the partner_api views. */
@Audience('partner') @Controller('partner')
export class PartnerController {
  constructor(@Inject(OrganizationService) private organization: OrganizationService, @Inject(GrowthService) private growth: GrowthService, @Inject(AccountsService) private accounts: AccountsService, @Inject(Clock) private clock: Clock, @Inject(Db) private db: Db, @Inject(CatalogueService) private catalogue: CatalogueService, @Inject(LeadsService) private leadsService: LeadsService, @Inject(PipelineService) private pipeline: PipelineService,
    @Inject(EnablementService) private enablement: EnablementService, @Inject(CrmService) private crm: CrmService, @Inject(ConversationsService) private talks: ConversationsService,
    @Inject(SharesService) private shares: SharesService, @Inject(QualificationService) private qualify: QualificationService) {}
  private read<T>(me: Actor, work: (tx: Tx) => Promise<T>) { return this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, work) }

  @Post('leads/sheet') @Can('leads') @HttpCode(200) leadSheet(@Me() me: Actor, @Input(z.object({ sheet: z.string().min(1, 'Choose a file or paste the cells').max(200_000, 'The sheet is too large'), submit: z.boolean().default(false) })) b: { sheet: string; submit: boolean }) {
    return this.organization.leadSheet(me, b.sheet, b.submit, (row) => { const r = Lead.safeParse(row); return r.success ? { data: r.data, errors: [] } : { errors: r.error.issues.filter((i) => i.path[0] !== 'productId').map((i) => `${i.path.join(' ')}: ${i.message}`) } })
  }
  /**
   * Only the partner views are read, so nothing of another partner's can be found, and no supplier's name
   * except where the product is sold under it. Each kind is left out for a role that cannot open it.
   */
  @Get('search') search(@Me() me: Actor, @Query(z.object({ q: z.string().trim().max(100).catch('') })) { q }: { q: string }) {
    if (q.length < 2) return { results: [] }
    const may = (what: Action) => !!me.can?.includes(what), match = like(q)
    return this.read(me, async (tx) => ({ results: [
      ...(may('catalogue') ? await tx.rows(`SELECT 'Product' AS what, '/partner/products/' || slug AS path, name AS title, brand_name AS about FROM partner_api.products WHERE concat_ws(' ', name, brand_name) ILIKE $1 ORDER BY name LIMIT 8`, [match]) : []),
      ...(may('referrals') ? await tx.rows(`SELECT 'Referral' AS what, '/partner/leads/' || id AS path, company_name AS title, concat_ws(', ', ref, product_name) AS about FROM partner_api.leads WHERE concat_ws(' ', company_name, ref, contact_name) ILIKE $1 ORDER BY submitted_at DESC LIMIT 8`, [match]) : []),
      ...(may('referrals') ? await tx.rows(`SELECT 'Deal' AS what, '/partner/deals/' || id AS path, customer_name AS title, concat_ws(', ', ref, product_name) AS about FROM partner_api.deals WHERE concat_ws(' ', customer_name, ref, product_name) ILIKE $1 ORDER BY created_at DESC LIMIT 8`, [match]) : []),
      ...(may('leads') ? await tx.rows(`SELECT 'Business you know' AS what, '/partner/customers/' || id AS path, name AS title, industry AS about FROM partner_api.prospects WHERE concat_ws(' ', name, industry) ILIKE $1 ORDER BY name LIMIT 8`, [match]) : []),
    ] }))
  }

  @Get('home') async home(@Me() me: Actor, @Query(z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() })) q: { from?: string; to?: string }) {
    const announcements = await this.organization.current(me.orgId, me.userId)
    const money = !!me.can?.includes('money'), now = this.clock.now(), m = monthToDate(now), [before90] = periodBefore(addDays(now, -90), now)
    return this.read(me, async (tx) => ({
      // This month against the same days of last month. Conversion looks at 90 days, since a month holds too few referrals.
      month: {
        ready: money ? await this.totals(tx) : [],
        earned: money ? await tx.rows(`SELECT currency, coalesce(sum(amount_minor) FILTER (WHERE created_at >= $1), 0)::bigint AS now, coalesce(sum(amount_minor) FILTER (WHERE created_at < $3), 0)::bigint AS before FROM partner_api.earnings WHERE kind <> 'fee' AND created_at >= $2 AND created_at <= $4 GROUP BY 1 ORDER BY 1`, [m.from, m.beforeFrom, m.beforeTo, m.to]) : [],
        referrals: await tx.row(`SELECT count(*) FILTER (WHERE submitted_at >= $1)::int AS now, count(*) FILTER (WHERE submitted_at < $3)::int AS before FROM partner_api.leads WHERE submitted_at >= $2`, [m.from, m.beforeFrom, m.beforeTo]),
        quarter: await tx.row(`SELECT count(*) FILTER (WHERE submitted_at >= $1)::int AS referrals, count(*) FILTER (WHERE submitted_at >= $1 AND won)::int AS won, count(*) FILTER (WHERE submitted_at < $1)::int AS referrals_before, count(*) FILTER (WHERE submitted_at < $1 AND won)::int AS won_before FROM partner_api.performance WHERE submitted_at >= $2`, [addDays(now, -90), before90]),
      },
      announcements, incidents: await this.growth.recentIncidents(),
      tasks: await tx.rows(`SELECT * FROM partner_api.tasks ORDER BY due_at`),
      done: await this.db.system((s) => s.rows(`SELECT id, title, done_at FROM core.tasks WHERE status = 'done' AND done_by = $1 AND done_at > now() - interval '1 day' AND org_id = $2 ORDER BY done_at DESC LIMIT 20`, [me.userId, me.orgId])),
      counts: await tx.row(`SELECT (SELECT count(*)::int FROM partner_api.leads WHERE status IN ('submitted', 'info_requested')) AS open_leads, (SELECT count(*)::int FROM partner_api.deals WHERE stage_type NOT IN ('won', 'lost')) AS active_deals,
        (SELECT count(*)::int FROM partner_api.deals WHERE stage_type = 'won') AS won_deals, (SELECT count(*)::int FROM partner_api.products WHERE partnership_status = 'approved') AS products`),
      earnings: await this.totals(tx, q),
      events: await tx.rows(`SELECT e.*, d.ref AS deal_ref, d.customer_name FROM partner_api.events e JOIN partner_api.deals d ON d.id = e.opportunity_id ORDER BY e.id DESC LIMIT 12`),
    }))
  }
  private totals(tx: Tx, range: { from?: string; to?: string } = {}) {
    return tx.rows(`SELECT currency, coalesce(sum(amount_minor) FILTER (WHERE status IN ('pending', 'approved')), 0)::bigint AS waiting, coalesce(sum(amount_minor) FILTER (WHERE status IN ('payable', 'processing')), 0)::bigint AS payable,
      coalesce(sum(amount_minor) FILTER (WHERE status IN ('paid', 'clawed_back')), 0)::bigint AS paid, coalesce(sum(amount_minor) FILTER (WHERE status IN ('on_hold', 'disputed')), 0)::bigint AS on_hold FROM partner_api.earnings WHERE created_at >= coalesce($1::date, '-infinity') AND created_at < coalesce($2::date + 1, 'infinity') GROUP BY currency ORDER BY currency`, [range.from ?? null, range.to ?? null])
  }

  @Post('announcements/:id/dismiss') @HttpCode(204) dismiss(@Me() me: Actor, @Id() id: string, @Input(z.object({ on: z.boolean() })) b: { on: boolean }) { return this.organization.dismiss(me.userId, id, b.on) }
  @Get('products') products(@Me() me: Actor, @Query(PartnerSearch) q: z.infer<typeof PartnerSearch>) {
    return this.read(me, async (tx) => ({ products: await searchProducts(tx, 'partner_api.products', q), ...(await filterChoices(tx, 'partner_api.products')) }))
  }
  @Put('favourites/:id') @Can('catalogue') @HttpCode(204) async favourite(@Me() me: Actor, @Id() id: string, @Input(z.object({ on: z.boolean() })) b: { on: boolean }) {
    await must(this.read(me, (tx) => tx.row(`SELECT 1 FROM partner_api.products WHERE id = $1`, [id])), 'Product')
    await this.db.system((tx) => b.on ? tx.rows(`INSERT INTO core.favourites (user_id, org_id, product_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [me.userId, me.orgId, id]) : tx.rows(`DELETE FROM core.favourites WHERE user_id = $1 AND org_id = $2 AND product_id = $3`, [me.userId, me.orgId, id]))
  }
  @Post('campaigns/:id/join') @Can('catalogue') @HttpCode(204) join(@Me() me: Actor, @Id() id: string) { return this.catalogue.joinCampaign(me, id) }
  @Get('campaigns') campaigns(@Me() me: Actor) { return this.read(me, (tx) => tx.rows(`SELECT * FROM partner_api.campaigns ORDER BY state = 'ended', starts_on DESC, title`)) }
  @Get('links') links(@Me() me: Actor) {
    return this.read(me, async (tx) => ({
      links: await tx.rows(`SELECT * FROM partner_api.referral_links ORDER BY state = 'active' DESC, created_at DESC`), codes: await tx.rows(`SELECT * FROM partner_api.referral_codes ORDER BY user_id IS NOT NULL, mine DESC, owner`),
      products: await tx.rows(`SELECT id, name FROM partner_api.products WHERE partnership_status = 'approved' AND availability = 'active' AND team_open ORDER BY name`),
    }))
  }
  @Get('attributions/:leadId') attribution(@Me() me: Actor, @Param('leadId') leadId: string) { return this.read(me, (tx) => tx.rows(`SELECT * FROM partner_api.attributions WHERE lead_id = $1 ORDER BY recorded_at`, [uuid.parse(leadId)])) }
  @Get('products/:slug') product(@Me() me: Actor, @Param('slug') slug: string) {
    return this.read(me, async (tx) => {
      const product = await must(tx.row(`SELECT * FROM partner_api.products WHERE slug = $1`, [slug]), 'Product')
      // Said before they fill anything in, not only after they are refused.
      const why: string[] = []
      const own = await this.db.system((s) => s.row(`SELECT status, lead_partner_id FROM core.organizations WHERE id = $1`, [me.orgId]))
      if (own && own.status !== 'active') why.push(own.status === 'pending' ? 'Your account is still waiting for approval.' : 'Your account is suspended.')
      if (!product.partnership_status || ['rejected', 'invited'].includes(product.partnership_status)) {
        if (own?.lead_partner_id && !product.allow_sub_partners) why.push('This product is only open to partners who joined directly, and you joined through another partner.')
      }
      if (product.team_open === false) why.push('Your team has not been given this product. Ask the owner of your organization.')
      return {
        why, product, agreement: await tx.row(`SELECT * FROM partner_api.agreement`), options: await tx.rows(`SELECT * FROM partner_api.product_options WHERE product_id = $1 ORDER BY name`, [product.id]),
        content: await tx.rows(`SELECT * FROM partner_api.content WHERE product_id = $1 ORDER BY kind, title`, [product.id]), slots: await tx.rows(`SELECT * FROM partner_api.demo_slots WHERE product_id = $1 AND starts_at > now() ORDER BY starts_at LIMIT 20`, [product.id]),
        courses: await tx.rows(`SELECT id, title, summary, jsonb_array_length(lessons) AS lessons, coalesce(cardinality(lessons_done), 0) AS done, EXISTS (SELECT 1 FROM partner_api.course_results r WHERE r.course_id = c.id AND r.mine AND r.passed AND (r.expires_at IS NULL OR r.expires_at > now())) AS passed FROM partner_api.courses c WHERE product_id = $1`, [product.id]),
      }
    })
  }
  @Post('products/:id/apply') @Can('catalogue') @HttpCode(200) apply(@Me() me: Actor, @Id() id: string, @Input(Apply) b: z.infer<typeof Apply>) { return this.catalogue.apply(me, id, b.agreementVersion, b.pitch) }

  // Own customers and referral links
  @Get('prospects') prospects(@Me() me: Actor) {
    return this.read(me, async (tx) => ({
      prospects: await tx.rows(`SELECT p.*, (SELECT count(*)::int FROM partner_api.prospect_contacts c WHERE c.prospect_id = p.id) AS contacts FROM partner_api.prospects p ORDER BY p.status = 'new' DESC, p.created_at DESC LIMIT 500`),
      links: await tx.rows(`SELECT * FROM partner_api.referral_links ORDER BY state = 'active' DESC, created_at DESC`), products: await tx.rows(`SELECT id, name, slug FROM partner_api.products WHERE partnership_status = 'approved' ORDER BY name`), team: await tx.rows(`SELECT id, name FROM partner_api.team ORDER BY name`),
    }))
  }
  @Get('customers') wonCustomers(@Me() me: Actor) { return this.accounts.partnerList(me) }
  @Get('customers/:id') wonCustomer(@Me() me: Actor, @Id() id: string) { return this.accounts.partnerOne(me, id) }
  @Get('prospects/:id') prospect(@Me() me: Actor, @Id() id: string) {
    return this.read(me, async (tx) => ({
      prospect: await must(tx.row(`SELECT * FROM partner_api.prospects WHERE id = $1`, [id]), 'Customer'), contacts: await tx.rows(`SELECT * FROM partner_api.prospect_contacts WHERE prospect_id = $1 ORDER BY name`, [id]),
      leads: await tx.rows(`SELECT * FROM partner_api.leads WHERE prospect_id = $1 ORDER BY submitted_at DESC`, [id]), tasks: await tx.rows(`SELECT * FROM partner_api.tasks WHERE prospect_id = $1 ORDER BY due_at`, [id]),
      products: await tx.rows(`SELECT id, name, currency, countries FROM partner_api.products WHERE partnership_status = 'approved' ORDER BY name`), team: await tx.rows(`SELECT id, name FROM partner_api.team ORDER BY name`),
      conversations: await tx.rows(`SELECT id, subject, last_at, unread FROM partner_api.conversations WHERE prospect_id = $1 ORDER BY last_at DESC`, [id]),
    }))
  }
  @Post('prospects') @Can('leads') addProspect(@Me() me: Actor, @Input(Prospect) b: z.infer<typeof Prospect>) { return this.crm.saveProspect(me, b) }
  @Post('prospects/import') @Can('leads') @HttpCode(200) importProspects(@Me() me: Actor, @Input(z.object({ rows: z.array(Prospect).min(1, 'The list is empty').max(1000, 'Add up to 1,000 at a time') })) b: { rows: Array<z.infer<typeof Prospect>> }) { return this.crm.importProspects(me, b.rows) }
  @Put('prospects/:id') @Can('leads') editProspect(@Me() me: Actor, @Id() id: string, @Input(Prospect) b: z.infer<typeof Prospect>) { return this.crm.saveProspect(me, b, id) }
  @Put('prospects/:id/status') @Can('leads') @HttpCode(204) prospectStatus(@Me() me: Actor, @Id() id: string, @Input(z.object({ status: z.enum(['new', 'contacted', 'interested', 'not_now']) })) b: { status: string }) { return this.crm.setProspectStatus(me, id, b.status) }
  @Post('prospects/:id/contacts') @Can('leads') @HttpCode(204) contact(@Me() me: Actor, @Id() id: string, @Input(Contact) b: z.infer<typeof Contact>) { return this.crm.saveContact(me, id, b, b.id) }
  @Delete('contacts/:id') @Can('leads') @HttpCode(204) removeContact(@Me() me: Actor, @Id() id: string) { return this.crm.removeContact(me, id) }
  @Post('links') @Can('leads') link(@Me() me: Actor, @Input(ReferralLink) b: z.infer<typeof ReferralLink>) { return this.crm.createLink(me, b) }
  @Put('links/:id') @Can('leads') @HttpCode(204) setLink(@Me() me: Actor, @Id() id: string, @Input(z.object({ active: z.boolean() })) b: { active: boolean }) { return this.crm.setLink(me, id, b.active) }

  // Training
  @Get('training') training(@Me() me: Actor) {
    return this.read(me, async (tx) => ({
      courses: await tx.rows(`SELECT id, title, summary, product_id, product_name, jsonb_array_length(lessons) AS lessons, coalesce(cardinality(lessons_done), 0) AS done FROM partner_api.courses ORDER BY product_name NULLS FIRST, title`), results: await tx.rows(`SELECT * FROM partner_api.course_results ORDER BY taken_at DESC LIMIT 200`),
      content: await tx.rows(`SELECT c.*, p.name AS product_name, p.slug AS product_slug FROM partner_api.content c JOIN partner_api.products p ON p.id = c.product_id WHERE p.partnership_status = 'approved' ORDER BY p.name, c.kind, c.title`),
    }))
  }
  @Get('courses/:id') course(@Me() me: Actor, @Id() id: string) {
    return this.read(me, async (tx) => ({ course: await must(tx.row(`SELECT * FROM partner_api.courses WHERE id = $1`, [id]), 'Course'), results: await tx.rows(`SELECT * FROM partner_api.course_results WHERE course_id = $1 AND mine ORDER BY taken_at DESC`, [id]) }))
  }
  @Get('courses/:id/paper') paper(@Me() me: Actor, @Id() id: string) { return this.enablement.paper(me, id) }
  @Get('path') path(@Me() me: Actor) { return this.qualify.path(me) }
  @Get('assignments') assignments(@Me() me: Actor) { return this.qualify.assignments(me) }
  @Post('assignments') @HttpCode(204) assign(@Me() me: Actor, @Input(z.object({ courseId: uuid, userId: uuid, dueOn: z.iso.date() })) b: { courseId: string; userId: string; dueOn: string }) { return this.qualify.assign(me, b.courseId, b.userId, b.dueOn) }
  @Post('commitments') @HttpCode(204) commit(@Me() me: Actor, @Input(z.object({ productId: uuid, name: text(120), accept: z.literal(true, { message: 'Tick the box to sign' }) })) b: { productId: string; name: string }) { return this.qualify.commit(me, b.productId, b.name) }
  @Post('courses/:id/lessons') @HttpCode(204) lesson(@Me() me: Actor, @Id() id: string, @Input(z.object({ lesson: z.number().int().min(0).max(200) })) b: { lesson: number }) { return this.enablement.finishLesson(me, id, b.lesson) }
  @Post('courses/:id/test') @HttpCode(200) test(@Me() me: Actor, @Id() id: string, @Input(z.object({ answers: z.array(z.number().int().min(0).max(20)).max(100) })) b: { answers: number[] }) { return this.enablement.takeTest(me, id, b.answers) }

  @Get('leads') leads(@Me() me: Actor) {
    return this.read(me, (tx) => tx.rows(`SELECT l.*, d.workflow, d.stage_key, d.stage_type FROM partner_api.leads l LEFT JOIN partner_api.deals d ON d.id = l.deal_id ORDER BY l.submitted_at DESC`))
  }
  /** What happened to one referral, oldest first. Only the steps a partner may know about, in the platform's words. */
  @Get('leads/:id/history') async history(@Me() me: Actor, @Id() id: string) {
    const lead = await must(this.read(me, (tx) => tx.row(`SELECT id, deal_id FROM partner_api.leads WHERE id = $1`, [id])), 'Lead')
    return this.db.system((tx) => tx.rows(`SELECT at, summary FROM core.domain_events WHERE (subject_type = 'lead' AND subject_id = $1 AND type IN ('lead.registered', 'lead.info_requested', 'lead.info_added', 'lead.rejected', 'lead.expired', 'lead.reassigned'))
      OR (opportunity_id = $2 AND type IN ('deal.opened', 'deal.stage_changed', 'order.created') AND 'partner' = ANY (visible_to)) ORDER BY at, id`, [lead.id, lead.deal_id]))
  }
  @Post('leads') @Can('leads') register(@Me() me: Actor, @Input(Lead) b: z.infer<typeof Lead>) { return this.leadsService.register(me, b) }
  @Put('leads/:id/owner') @Can('leads') @HttpCode(204) reassign(@Me() me: Actor, @Id() id: string, @Input(z.object({ userId: uuid })) b: { userId: string }) { return this.leadsService.reassign(me, id, b.userId) }
  @Post('leads/:id/info') @Can('leads') @HttpCode(204) info(@Me() me: Actor, @Id() id: string, @Input(z.object({ requirement: text() })) b: { requirement: string }) { return this.leadsService.addInfo(me, id, b.requirement) }

  @Get('deals') deals(@Me() me: Actor) { return this.read(me, (tx) => tx.rows(`SELECT * FROM partner_api.deals ORDER BY created_at DESC`)) }
  @Get('deals/:id') deal(@Me() me: Actor, @Id() id: string) {
    return this.read(me, async (tx) => ({
      deal: await must(tx.row(`SELECT * FROM partner_api.deals WHERE id = $1`, [id]), 'Deal'),
      // Only reached once the deal above was found through the partner's own view.
      steps: await this.db.system((s) => s.rows(`SELECT s.id, s.title, s.done_at, s.due_on::text, s.order_id FROM core.onboarding_steps s JOIN core.orders o ON o.id = s.order_id WHERE o.opportunity_id = $1 ORDER BY o.ref, s.position`, [id])),
      events: await tx.rows(`SELECT * FROM partner_api.events WHERE opportunity_id = $1 ORDER BY id DESC`, [id]),
      messages: await tx.rows(`SELECT * FROM partner_api.messages WHERE opportunity_id = $1 ORDER BY created_at, seq`, [id]),
      activities: await tx.rows(`SELECT * FROM partner_api.activities WHERE opportunity_id = $1 ORDER BY occurred_at DESC`, [id]),
      orders: await tx.rows(`SELECT * FROM partner_api.orders WHERE opportunity_id = $1 ORDER BY ref`, [id]),
      earnings: await tx.rows(`SELECT * FROM partner_api.earnings WHERE opportunity_id = $1 ORDER BY created_at DESC`, [id]),
      demos: await tx.rows(`SELECT * FROM partner_api.demos WHERE opportunity_id = $1 ORDER BY created_at DESC`, [id]),
      quotes: await tx.rows(`SELECT * FROM partner_api.quotes WHERE opportunity_id = $1 ORDER BY version DESC`, [id]),
      files: await tx.rows(`SELECT * FROM partner_api.files WHERE opportunity_id = $1 ORDER BY created_at DESC`, [id]),
      comments: await tx.rows(`SELECT * FROM partner_api.comments WHERE opportunity_id = $1 ORDER BY created_at`, [id]),
      consents: await tx.rows(`SELECT * FROM partner_api.consents WHERE opportunity_id = $1`, [id]),
      entitlement: await tx.row(`SELECT * FROM partner_api.entitlements WHERE opportunity_id = $1`, [id]),
      tasks: await tx.rows(`SELECT * FROM partner_api.tasks WHERE opportunity_id = $1 ORDER BY due_at`, [id]),
      team: await tx.rows(`SELECT id, name FROM partner_api.team ORDER BY name`),
      offer: await tx.row(`SELECT p.price_minor, p.billing, p.currency, p.max_discount_bps, p.volume_breaks, p.slug FROM partner_api.products p JOIN partner_api.deals d ON d.product_id = p.id WHERE d.id = $1`, [id]),
      options: await tx.rows(`SELECT o.* FROM partner_api.product_options o JOIN partner_api.deals d ON d.product_id = o.product_id WHERE d.id = $1 ORDER BY o.name`, [id]),
      slots: await tx.rows(`SELECT s.* FROM partner_api.demo_slots s JOIN partner_api.deals d ON d.product_id = s.product_id WHERE d.id = $1 AND s.starts_at > now() ORDER BY s.starts_at LIMIT 20`, [id]),
    }))
  }
  @Post('deals/:id/stage') @Can('deals') @HttpCode(204) stage(@Me() me: Actor, @Id() id: string, @Input(Stage) b: z.infer<typeof Stage>) { return this.pipeline.moveStage(me, id, b.to, b.evidence) }
  @Post('deals/:id/activities') @Can('deals') @HttpCode(204) activity(@Me() me: Actor, @Id() id: string, @Input(Activity) b: z.infer<typeof Activity>) { return this.pipeline.addActivity(me, id, b) }
  @Post('deals/:id/messages') @Can('deals') message(@Me() me: Actor, @Id() id: string, @Input(DealMessage) b: z.infer<typeof DealMessage>) { return this.talks.toDeal(me, id, b.to, b.body) }

  @Get('messages') @Can('deals') messages(@Me() me: Actor) {
    return this.read(me, (tx) => tx.rows(`SELECT c.*, m.body, m.sender, m.mine FROM partner_api.conversations c LEFT JOIN LATERAL (SELECT body, sender, mine FROM partner_api.messages WHERE conversation_id = c.id ORDER BY created_at DESC, seq DESC LIMIT 1) m ON true ORDER BY c.last_at DESC LIMIT 200`))
  }
  @Get('messages/:id') @Can('deals') conversation(@Me() me: Actor, @Id() id: string) { return this.talks.oneFor(me, id) }
  @Post('messages') @Can('deals') startTalk(@Me() me: Actor, @Input(z.object({ subject: text(150), body: text(5000) })) b: { subject: string; body: string }) { return this.talks.start(me, me.orgId, b.subject, b.body) }
  @Post('messages/:id') @Can('deals') async answer(@Me() me: Actor, @Id() id: string, @Input(Message) b: z.infer<typeof Message>) {
    await must(this.read(me, (tx) => tx.row(`SELECT 1 FROM partner_api.conversations WHERE id = $1`, [id])), 'Conversation')
    return this.talks.post(me, id, b.body)
  }

  // What the organization passes on to its people. The views show members only their own.
  @Get('shares') memberShares(@Me() me: Actor, @Query(z.object({ sample: optionalText(20), currency: z.string().length(3).default('USD') })) q: { sample?: string; currency: string }) {
    return this.read(me, async (tx) => {
      const rules = await tx.rows(`SELECT * FROM partner_api.member_rules ORDER BY status = 'waiting' DESC, for_leader, user_id NULLS FIRST, starts_on DESC, created_at DESC`)
      const people = await tx.rows(`SELECT id, name, role, me, team_id FROM partner_api.team WHERE status = 'active' ORDER BY name`)
      const teams = await tx.rows(`SELECT id, leader_id, leader FROM partner_api.teams`)
      return {
        rules, people, today: this.shares.today(),
        shares: await tx.rows(`SELECT * FROM partner_api.member_shares ORDER BY created_at DESC, id LIMIT 500`),
        balances: await tx.rows(`SELECT * FROM partner_api.member_balances ORDER BY here DESC, member, currency`),
        payments: await tx.rows(`SELECT * FROM partner_api.member_payments ORDER BY paid_on DESC, id LIMIT 200`),
        exitRule: (await tx.row(`SELECT * FROM partner_api.exit_rule`)) ?? null,
        preview: this.preview(rules, people, teams, q.sample, q.currency),
      }
    })
  }
  /** Each person's part of an example commission, now and with every waiting change approved. */
  private preview(rules: Array<Record<string, any>>, people: Array<Record<string, any>>, teams: Array<Record<string, any>>, sample: string | undefined, currency: string) {
    if (!sample) return null
    const total = parseMoney(sample, currency)
    // The same order the database uses: a person's own rule first, then the newest.
    const newest = (list: Array<Record<string, any>>) => [...list].sort((a, b) => Number(!!b.user_id) - Number(!!a.user_id) || Number(b.starts_on) - Number(a.starts_on) || Number(b.decided_at ?? b.created_at) - Number(a.decided_at ?? a.created_at))[0]
    const part = (userId: string, role: string, statuses: string[], top: boolean) => {
      const found = newest(rules.filter((r) => statuses.includes(r.status) && !r.for_leader && (r.user_id === userId || (!r.user_id && ['member', 'leader'].includes(role)))))
      if (!found) return 0n
      const levels = (found.tiers ?? []).map((t: { from: string; bps: number }) => ({ from: BigInt(t.from), bps: t.bps }))
      const rule: MemberRule = found.kind === 'fixed' ? { kind: 'fixed', amountMinor: BigInt(found.amount_minor), currency: found.currency }
        : { kind: 'percent', shareBps: top && found.kind === 'tiered' ? tierRate(found.share_bps, levels, levels.at(-1).from) : found.share_bps }
      return memberShare(rule, total, currency)
    }
    const incentive = newest(rules.filter((r) => r.status === 'approved' && r.for_leader))
    const forLeader = (p: Record<string, any>) => {
      const leader = teams.find((t) => t.id === p.team_id)
      if (!incentive || !leader?.leader_id || leader.leader_id === p.id) return 0n
      return memberShare({ kind: 'percent', shareBps: incentive.share_bps }, total, currency)
    }
    return {
      currency, total_minor: total,
      rows: people.map((p) => {
        const now = part(p.id, p.role, ['approved'], false), leader = forLeader(p), leaderPart = leader < total - now ? leader : total - now
        return { id: p.id, name: p.name, now_minor: now, top_minor: part(p.id, p.role, ['approved'], true), new_minor: part(p.id, p.role, ['approved', 'waiting'], false), leader_minor: leaderPart, keeps_minor: total - now - leaderPart }
      }).filter((r) => r.now_minor || r.new_minor || r.leader_minor),
    }
  }
  @Post('share-rules') @Can('team') @HttpCode(204) proposeRule(@Me() me: Actor, @Input(NewRule) b: z.infer<typeof NewRule>) { return this.shares.propose(me, b) }
  @Post('share-rules/:id/decision') @Can('approve') @HttpCode(204) decideRule(@Me() me: Actor, @Id() id: string, @Input(z.object({ approve: z.enum(['yes', 'no']), password: optionalText(200) })) b: { approve: 'yes' | 'no'; password?: string }) { return this.shares.decide(me, id, b.approve === 'yes', b.password) }

  @Put('exit-rule') @Can('team') @HttpCode(204) exitRule(@Me() me: Actor, @Input(z.object({ keepPending: z.enum(['yes', 'no']) })) b: { keepPending: 'yes' | 'no' }) { return this.shares.setExitRule(me, b.keepPending === 'yes') }
  @Post('member-payments') @Can('pay') @HttpCode(204) payMember(@Me() me: Actor, @Input(z.object({ userId: uuid, amount, currency: z.string().length(3), paidOn: day, reference: text(120) })) b: { userId: string; amount: string; currency: string; paidOn: string; reference: string }) { return this.shares.pay(me, b) }

  @Get('earnings') @Can('money') earnings(@Me() me: Actor) {
    return this.read(me, async (tx) => ({ totals: await this.totals(tx), items: await tx.rows(`SELECT * FROM partner_api.earnings ORDER BY created_at DESC, id LIMIT 500`), payouts: await tx.rows(`SELECT * FROM partner_api.payouts ORDER BY created_at DESC`),
      withdrawals: await tx.rows(`SELECT * FROM partner_api.withdrawals ORDER BY created_at DESC`),
      ready: await tx.rows(`SELECT e.currency, sum(e.amount_minor)::bigint AS amount_minor, m.min_payout_minor AS minimum_minor FROM partner_api.earnings e LEFT JOIN partner_api.payout_minimums m ON m.currency = e.currency
        WHERE e.status = 'payable' GROUP BY e.currency, m.min_payout_minor HAVING sum(e.amount_minor) > 0 ORDER BY e.currency`),
      accounts: await tx.rows(`SELECT id, institution, hint, is_default FROM partner_api.payout_accounts WHERE status = 'verified' ORDER BY is_default DESC, created_at`),
      minimums: await tx.rows(`SELECT currency, min_payout_minor FROM partner_api.payout_minimums WHERE min_payout_minor > 0 ORDER BY currency`) }))
  }
}
