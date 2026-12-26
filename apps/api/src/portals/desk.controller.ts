import { ApprovalsService } from '../billing/approvals.service.ts'
import { GrowthService } from '../account/growth.service.ts'
import { FraudService } from '../support/fraud.service.ts'
import { type AnnouncementInput, OrganizationService } from '../account/organization.service.ts'
import type { Tx } from '@app/db'
import { WORKFLOW_TEMPLATES } from '@app/domain'
import { Delete, Controller, Get, HttpCode, Inject, Post, Put, Param } from '@nestjs/common'
import { AccountsService } from '../customers/accounts.service.ts'
import { z } from 'zod'
import { OrdersService } from '../billing/orders.service.ts'
import { PaymentsService } from '../billing/payments.service.ts'
import { PayoutsService } from '../billing/payouts.service.ts'
import { QuotesService } from '../billing/quotes.service.ts'
import { CatalogueService } from '../catalogue/catalogue.service.ts'
import { money, PolicyInput } from '../catalogue/policy.ts'
import { CrmService } from '../crm/crm.service.ts'
import { IdentityService } from '../identity/identity.service.ts'
import { InsightsService, type Metric, TARGETS } from '../insights/insights.service.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { PipelineService } from '../pipeline/pipeline.service.ts'
import { type Actor, Db, must, notify, recordEvent, RuleError, setting } from '../shared/core.ts'
import { day, amount, Audience, bps, currency, Id, Input, Me, optionalText, Roles, text, uuid, offset, like, Listing, Paging, Query } from '../shared/http.ts'
import { Activity, Lead, Stage } from './partner.controller.ts'

const Reason = z.object({ reason: text() })
export const Supply = z.object({
  supplierId: uuid, categoryId: uuid, billing: z.enum(['one_time', 'monthly', 'annual']), currency, pricingModel: z.enum(['net', 'share']).default('net'),
  netPrice: amount.optional(), listPrice: amount.optional(), totalCommissionBps: bps.optional(), whiteLabelAllowed: z.boolean().default(true), deliveryTerms: optionalText(),
})
const Product = z.object({
  offerId: uuid.optional(), supply: Supply.optional(), name: text(120), summary: text(300), description: text(5000), features: z.array(text(200)).max(40).default([]), brandMode: z.enum(['platform', 'supplier']), salesControl: z.enum(['shared', 'partner_led', 'supplier_led']).default('shared'),
  workflow: text(60).optional(), productType: z.enum(['saas', 'software', 'hardware', 'goods', 'service', 'training']).optional(), price: amount.optional(), commission: PolicyInput, overrideReason: optionalText(500),
})
const Checklist = z.object({ filesRebranded: z.boolean(), metadataRemoved: z.boolean(), neutralDemoAddress: z.boolean(), noCompanyLinks: z.boolean() }).partial().transform((c) => ({ filesRebranded: false, metadataRemoved: false, neutralDemoAddress: false, noCompanyLinks: false, ...c }))
const Plan = z.object({ managerId: uuid.optional(), checkInDays: z.number().int().min(7).max(365).optional(), nextCheckIn: day.optional() })

/** A customer who came to the desk itself, such as by phone. */
const Direct = Lead.omit({ prospectId: true })
const LeadDecision = z.object({ decision: z.enum(['accepted', 'rejected', 'info_requested']), partnerMessage: optionalText(), internalNote: optionalText() })
const Shares = z.object({ shares: z.array(z.object({ partnerOrgId: z.uuid(), role: text(100), shareBps: bps })).min(1).max(10), reason: text() })
const Win = z.object({ quantity: z.number().int().min(1).max(1_000_000), taxBps: bps })
const MoreOrder = Win.extend({ productId: z.uuid(), kind: z.enum(['upsell', 'cross_sell']) })
const Manual = z.object({ amount, bankReference: text(120), fee: amount.default('0') })
const Settle = z.discriminatedUnion('status', [z.object({ status: z.literal('paid'), bankReference: text(120) }), z.object({ status: z.literal('failed'), note: text() })])

const QuoteDecision = z.discriminatedUnion('status', [z.object({ status: z.literal('approved'), taxBps: bps.optional(), note: optionalText(500) }), z.object({ status: z.literal('rejected'), note: text(500) })])

/** The platform team's workspace. Everything here sees both sides. */
const Campaign = z.object({ productId: uuid, title: text(120), terms: text(4000), eligibility: optionalText(1000), specialRules: optionalText(2000), startsOn: z.iso.date('Choose a start date'), endsOn: z.iso.date('Choose an end date'),
  needsApproval: z.boolean().default(false), maxPartners: z.coerce.number().int().min(1).max(100_000).optional(), rateBps: bps.min(1).optional(), targetKind: z.enum(['leads', 'wins']).optional(), targetCount: z.coerce.number().int().min(1).max(100_000).optional(), overrideReason: optionalText(500) })
type PageOf = z.infer<typeof Paging>
type ListOf = z.infer<typeof Listing>

@Audience('platform') @Controller('desk')
export class DeskController {
  constructor(@Inject(OrganizationService) private organization: OrganizationService, @Inject(AccountsService) private accounts: AccountsService, @Inject(Db) private db: Db, @Inject(IdentityService) private identity: IdentityService, @Inject(CatalogueService) private catalogue: CatalogueService, @Inject(LeadsService) private leadsService: LeadsService,
    @Inject(PipelineService) private pipeline: PipelineService, @Inject(OrdersService) private orders: OrdersService, @Inject(PaymentsService) private payments: PaymentsService, @Inject(PayoutsService) private payouts: PayoutsService,
    @Inject(QuotesService) private quotes: QuotesService, @Inject(CrmService) private crm: CrmService, @Inject(FraudService) private fraud: FraudService, @Inject(GrowthService) private growth: GrowthService, @Inject(ApprovalsService) private secondPerson: ApprovalsService,
    @Inject(InsightsService) private insights: InsightsService) {}
  private read<T>(work: (tx: Tx) => Promise<T>) { return this.db.system(work) }

  @Get('transfers') waitingTransfers() { return this.growth.waitingTransfers().then((transfers) => ({ transfers })) }
  @Post('transfers/:id') @Roles() @HttpCode(204) decideTransfer(@Me() me: Actor, @Id() id: string, @Input(z.object({ approve: z.boolean(), note: optionalText(500) })) b: { approve: boolean; note?: string }) { return this.growth.decideTransfer(me, id, b.approve, b.note) }
  @Get('incidents') incidents() { return this.growth.incidents().then((incidents) => ({ incidents })) }
  @Post('incidents') @Roles() @HttpCode(204) reportIncident(@Me() me: Actor, @Input(z.object({ message: text(300), startedOn: z.iso.date('Choose the day it started') })) b: { message: string; startedOn: string }) { return this.growth.reportIncident(me, b.message, b.startedOn) }
  @Post('incidents/:id/resolve') @Roles() @HttpCode(204) resolveIncident(@Me() me: Actor, @Id() id: string) { return this.growth.resolveIncident(me, id) }
  /** What a partner sees, read through the partner's own views, so nothing extra and nothing to press. Every look is recorded and they are told. */
  @Get('organizations/:id/screen') @Roles('compliance') async screen(@Me() me: Actor, @Id() id: string) {
    const owner = await must(this.db.system((tx) => tx.row(`SELECT m.user_id, o.name FROM core.memberships m JOIN core.organizations o ON o.id = m.org_id AND o.kind = 'partner' WHERE m.org_id = $1 AND m.role = 'owner' AND m.status = 'active' LIMIT 1`, [id])), 'Partner')
    await this.db.system(async (tx) => {
      // One notice for each person looking, each day, however often the page is loaded.
      const today = await tx.row(`SELECT 1 FROM core.domain_events WHERE type = 'organization.screen_viewed' AND subject_id = $1 AND actor_user_id = $2 AND at > now() - interval '1 day'`, [id, me.userId])
      if (today) return
      await recordEvent(tx, me, { type: 'organization.screen_viewed', subject: ['organization', id], partnerOrgId: id, summary: `${me.userName} looked at this account's screen` })
      await notify(tx, { orgId: id, action: 'account', title: `${me.userName} from our team looked at your account screen. Nothing could be changed.`, place: 'account' })
    })
    return this.db.run({ as: 'partner', orgId: id, userId: owner.user_id }, async (tx) => ({
      name: owner.name,
      tasks: await tx.rows(`SELECT title, due_at FROM partner_api.tasks ORDER BY due_at LIMIT 50`),
      leads: await tx.rows(`SELECT ref, company_name, product_name, status, submitted_at FROM partner_api.leads ORDER BY submitted_at DESC LIMIT 100`),
      deals: await tx.rows(`SELECT ref, customer_name, product_name, stage_key FROM partner_api.deals ORDER BY created_at DESC LIMIT 100`),
      earnings: await tx.rows(`SELECT created_at, currency, amount_minor, status, explanation FROM partner_api.earnings ORDER BY created_at DESC LIMIT 100`),
      links: await tx.rows(`SELECT code, campaign, product_name, state, visits FROM partner_api.referral_links ORDER BY created_at DESC LIMIT 50`),
    }))
  }
  @Get('fraud') fraudView() { return this.fraud.overview() }
  @Post('fraud/cases') @Roles('finance') openCase(@Me() me: Actor, @Input(z.object({ orgId: uuid, subject: text(300) })) b: { orgId: string; subject: string }) { return this.fraud.open(me, b.orgId, b.subject) }
  @Post('fraud/cases/:id/notes') @Roles('finance') @HttpCode(204) caseNote(@Me() me: Actor, @Id() id: string, @Input(z.object({ body: text(2000) })) b: { body: string }) { return this.fraud.note(me, id, b.body) }
  @Post('fraud/cases/:id/close') @Roles('finance') @HttpCode(204) closeCase(@Me() me: Actor, @Id() id: string, @Input(z.object({ outcome: z.enum(['cleared', 'confirmed']), reason: text(2000) })) b: { outcome: 'cleared' | 'confirmed'; reason: string }) { return this.fraud.close(me, id, b.outcome, b.reason) }
  @Post('fraud/cases/:id/recover') @Roles('finance') @HttpCode(204) recover(@Me() me: Actor, @Id() id: string, @Input(z.object({ payableId: uuid, reason: text(300) })) b: { payableId: string; reason: string }) { return this.fraud.recover(me, id, b.payableId, b.reason) }
  @Post('fraud/leads/:id/clear') @Roles('finance') @HttpCode(204) clearFlags(@Me() me: Actor, @Id() id: string, @Input(Reason) b: { reason: string }) { return this.fraud.clearFlags(me, id, b.reason) }

  @Put('targets') @Roles('finance') @HttpCode(204) companyTarget(@Me() me: Actor, @Input(z.object({ metric: z.enum(TARGETS), currency: currency.optional(), target: z.string().trim().max(20).default('') })) b: { metric: Metric; currency?: string; target: string }) {
    const count = b.metric === 'won'
    if (!count && !b.currency) throw new RuleError('Choose a currency')
    if (count && b.target && !/^\d{1,6}$/.test(b.target)) throw new RuleError('Give a whole number of deals')
    return this.insights.setCompanyTarget(me, b.metric, count ? '' : b.currency!, !b.target ? 0n : count ? BigInt(b.target) : money(b.target, b.currency!))
  }
  @Get('home') async home(@Me() me: Actor) {
    const board = await this.insights.deskHome(me)
    return this.read(async (tx) => ({
      board,
      done: await tx.rows(`SELECT id, title, done_at FROM core.tasks WHERE status = 'done' AND done_by = $1 AND done_at > now() - interval '1 day' AND org_id IS NULL ORDER BY done_at DESC LIMIT 20`, [me.userId]),
      tasks: await tx.rows(`SELECT t.*, u.name AS assignee, o.id AS account_org_id, o.kind AS account_kind FROM core.tasks t LEFT JOIN core.users u ON u.id = t.assignee_id
        LEFT JOIN core.payout_accounts a ON t.kind = 'verify_payout_account' AND a.id::text = split_part(t.dedupe_key, ':', 2)
        LEFT JOIN core.organizations o ON o.id::text = CASE WHEN t.kind IN ('add_payout_account', 'close_account', 'review_reactivation') THEN split_part(t.dedupe_key, ':', 2) ELSE a.org_id::text END
        WHERE t.status = 'open' AND t.org_id IS NULL ORDER BY t.priority = 'high' DESC, t.due_at`),
      team: await tx.rows(`SELECT u.id, u.name FROM core.memberships m JOIN core.users u ON u.id = m.user_id JOIN core.organizations o ON o.id = m.org_id WHERE o.kind = 'platform' ORDER BY u.name`),
      counts: await tx.row(`SELECT (SELECT count(*)::int FROM core.organizations WHERE kind = 'partner' AND status = 'pending') AS pending_orgs,
        (SELECT count(*)::int FROM core.partnerships WHERE status = 'applied') AS pending_partnerships, (SELECT count(*)::int FROM core.leads WHERE status IN ('submitted', 'info_requested')) AS open_leads,
        (SELECT count(*)::int FROM core.messages WHERE status = 'held') + (SELECT count(*)::int FROM core.inbound_emails WHERE status = 'waiting') AS held_messages, (SELECT count(*)::int FROM core.tasks WHERE status = 'open' AND kind = 'answer_customer') AS to_answer, (SELECT count(*)::int FROM core.opportunities WHERE stage_type NOT IN ('won', 'lost')) AS active_deals`),
      money: await this.balances(tx),
    }))
  }
  /** Per entity and currency. Credits are shown as positive for accounts that normally hold them. */
  private balances(tx: Tx) {
    return tx.rows(`SELECT e.code AS entity, e.name AS entity_name, t.currency, coalesce(sum(l.amount_minor) FILTER (WHERE account = 'cash'), 0)::bigint AS cash,
      coalesce(-sum(l.amount_minor) FILTER (WHERE account IN ('supplier_held', 'supplier_released')), 0)::bigint AS owed_suppliers, coalesce(-sum(l.amount_minor) FILTER (WHERE account IN ('partner_held', 'partner_released')), 0)::bigint AS owed_partners,
      coalesce(-sum(l.amount_minor) FILTER (WHERE account = 'tax_payable'), 0)::bigint AS tax, coalesce(-sum(l.amount_minor) FILTER (WHERE account = 'customer_credit'), 0)::bigint AS customer_credit,
      coalesce(-sum(l.amount_minor) FILTER (WHERE account = 'platform_margin'), 0)::bigint AS margin, coalesce(sum(l.amount_minor) FILTER (WHERE account = 'gateway_fees'), 0)::bigint AS gateway_fees, sum(l.amount_minor)::bigint AS difference
      FROM core.ledger_entries l JOIN core.ledger_transactions t ON t.id = l.transaction_id JOIN core.legal_entities e ON e.id = t.entity_id GROUP BY e.code, e.name, t.currency ORDER BY e.code, t.currency`)
  }

  // Approvals
  @Get('approvals') approvals() {
    return this.read(async (tx) => ({
      conversions: await tx.rows(`SELECT c.id, c.name, c.country, c.requested_at, o.name AS person, o.id AS org_id FROM core.conversion_requests c JOIN core.organizations o ON o.id = c.org_id WHERE c.status = 'requested' ORDER BY c.requested_at`),
      changes: await tx.rows(`SELECT a.id, a.summary, a.requested_at, u.name AS requested_by, a.requested_by AS by_id FROM core.approvals a JOIN core.users u ON u.id = a.requested_by WHERE a.status = 'pending' ORDER BY a.requested_at`),
      organizations: await tx.rows(`SELECT o.id, o.ref, o.kind, o.name, o.country, o.website, o.industries, o.about, o.status, o.created_at, o.partner_type, o.verification, u.name AS contact, u.email, o.ownership, (SELECT string_agg(x.ref, ', ') FROM core.organizations x WHERE x.id <> o.id AND x.kind = o.kind AND lower(trim(coalesce(x.legal_name, x.name))) = lower(trim(coalesce(o.legal_name, o.name)))) AS same_name FROM core.organizations o JOIN LATERAL (SELECT u.name, u.email FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = o.id ORDER BY m.role = 'admin' DESC, m.joined_at LIMIT 1) u ON true WHERE o.kind = 'partner' AND o.id <> core.house() ORDER BY o.status = 'pending' DESC, o.created_at DESC`),
      partnerships: await tx.rows(`SELECT ps.id, ps.status, ps.pitch, ps.applied_at, ps.agreement_version, ps.flags, o.id AS partner_org_id, o.name AS partner_name, o.country, o.industries, p.name AS product_name FROM core.partnerships ps JOIN core.organizations o ON o.id = ps.partner_org_id JOIN core.products p ON p.id = ps.product_id ORDER BY ps.status = 'applied' DESC, ps.applied_at DESC`),
    }))
  }
  @Post('approvals/:id') @Roles('finance') @HttpCode(204) decideChange(@Me() me: Actor, @Id() id: string, @Input(z.object({ approve: z.enum(['yes', 'no']) })) b: { approve: 'yes' | 'no' }) { return this.secondPerson.decide(me, id, b.approve === 'yes') }
  @Post('conversions/:id') @Roles() @HttpCode(204) conversion(@Me() me: Actor, @Id() id: string, @Input(z.object({ approve: z.enum(['yes', 'no']), note: optionalText(300) })) b: { approve: 'yes' | 'no'; note?: string }) { return this.organization.decideConversion(me, id, b.approve === 'yes', b.note) }
  @Get('announcements') async announcements() { return { announcements: await this.organization.allAnnouncements() } }
  @Post('announcements') @Roles() @HttpCode(204) announce(@Me() me: Actor, @Input(z.object({ title: text(160), body: text(2000), audience: z.enum(['all', 'individual', 'organization']), startsOn: z.iso.date('Choose a start date'), endsOn: z.iso.date('Choose an end date') })) b: AnnouncementInput) { return this.organization.announce(me, b) }
  @Delete('announcements/:id') @Roles() @HttpCode(204) endAnnouncement(@Id() id: string) { return this.organization.endAnnouncement(id) }
  @Post('organizations/:id/approve') @Roles() @HttpCode(204) approveOrg(@Me() me: Actor, @Id() id: string) { return this.identity.setOrgStatus(me, id, 'active') }
  @Post('organizations/:id/suspend') @Roles() @HttpCode(204) suspendOrg(@Me() me: Actor, @Id() id: string, @Input(Reason) b: { reason: string }) { return this.identity.setOrgStatus(me, id, 'suspended', b.reason) }
  @Post('partnerships/:id/decision') @HttpCode(204) partnership(@Me() me: Actor, @Id() id: string, @Input(z.object({ status: z.enum(['approved', 'rejected', 'suspended']) })) b: { status: 'approved' | 'rejected' | 'suspended' }) { return this.catalogue.decidePartnership(me, id, b.status) }

  // Products
  @Get('products') products() {
    return this.read(async (tx) => ({
      products: await tx.rows(`SELECT p.*, c.name AS category, pr.price_minor, pr.version AS price_version, pol.components, pol.version AS policy_version, f.id AS offer_id, f.ref AS offer_ref, f.pricing_model, f.net_price_minor, f.total_commission_bps, o.id AS supplier_id, o.name AS supplier_name
        FROM core.products p JOIN core.categories c ON c.id = p.category_id JOIN core.current_prices pr ON pr.product_id = p.id JOIN core.current_policies pol ON pol.product_id = p.id JOIN core.current_sources s ON s.product_id = p.id JOIN core.supplier_offers f ON f.id = s.offer_id JOIN core.organizations o ON o.id = f.supplier_org_id ORDER BY p.created_at DESC`),
      workflows: [...Object.entries(WORKFLOW_TEMPLATES).map(([key, w]) => ({ key, name: w.name })), ...(await tx.rows<{ key: string; name: string }>(`SELECT key, name FROM core.workflow_templates ORDER BY name`))],
      // What the one-form product page needs: whom to buy from, on which terms, and how much profit must remain.
      suppliers: await tx.rows(`SELECT id, name FROM core.organizations WHERE kind = 'supplier' AND status = 'active' ORDER BY name`),
      offers: await tx.rows(`SELECT f.id, f.ref, f.title, f.currency, f.billing, f.pricing_model, f.net_price_minor, f.white_label_allowed, o.name AS supplier_name FROM core.supplier_offers f JOIN core.organizations o ON o.id = f.supplier_org_id WHERE f.status = 'approved' AND o.status = 'active' ORDER BY o.name, f.title`),
      margin: { minMarginBps: await setting(tx, 'min_margin_bps'), gatewayAllowanceBps: await setting(tx, 'gateway_allowance_bps') },
      categories: await tx.rows(`SELECT c.*, coalesce(array_agg(cc.country::text) FILTER (WHERE cc.country IS NOT NULL), '{}') AS countries FROM core.categories c LEFT JOIN core.category_countries cc ON cc.category_id = c.id GROUP BY c.id ORDER BY c.name`),
    }))
  }
  @Post('products') createProduct(@Me() me: Actor, @Input(Product) b: z.infer<typeof Product>) { return this.catalogue.createProduct(me, b) }
  @Post('products/:id/publish') @HttpCode(204) publish(@Me() me: Actor, @Id() id: string, @Input(Checklist) b: z.infer<typeof Checklist>) { return this.catalogue.publish(me, id, b) }
  @Post('products/:id/pause') @HttpCode(204) pause(@Me() me: Actor, @Id() id: string) { return this.catalogue.pause(me, id) }
  @Put('products/:id/availability') @Roles() @HttpCode(204) availability(@Me() me: Actor, @Id() id: string, @Input(z.object({ availability: z.enum(['active', 'unavailable', 'paused', 'discontinued']) })) b: { availability: 'active' | 'unavailable' | 'paused' | 'discontinued' }) { return this.catalogue.setAvailability(me, id, b.availability) }
  @Get('campaigns') campaigns() {
    return this.db.system(async (tx) => ({
      campaigns: await tx.rows(`SELECT c.id, c.product_id, c.title, c.terms, c.eligibility, c.special_rules, c.starts_on::text, c.ends_on::text, c.needs_approval, c.max_partners, c.rate_bps, c.target_kind, c.target_count, p.name AS product_name FROM core.campaigns c JOIN core.products p ON p.id = c.product_id ORDER BY c.ends_on DESC`),
      products: await tx.rows(`SELECT id, name FROM core.products WHERE status = 'published' ORDER BY name`),
      joins: await tx.rows(`SELECT j.campaign_id, j.org_id, o.name AS partner, j.status, j.requested_at FROM core.campaign_joins j JOIN core.organizations o ON o.id = j.org_id ORDER BY j.requested_at`),
      partners: await tx.rows(`SELECT DISTINCT ps.product_id, o.id, o.name FROM core.partnerships ps JOIN core.organizations o ON o.id = ps.partner_org_id WHERE ps.status = 'approved' ORDER BY o.name`),
    }))
  }
  @Post('campaigns/:id/joins/:orgId') @Roles() @HttpCode(204) decideJoin(@Me() me: Actor, @Id() id: string, @Param('orgId') orgId: string, @Input(z.object({ approve: z.enum(['yes', 'no']), note: optionalText(300) })) b: { approve: 'yes' | 'no'; note?: string }) { return this.catalogue.decideJoin(me, id, uuid.parse(orgId), b.approve === 'yes', b.note) }
  @Put('campaigns/:id/target') @Roles() @HttpCode(204) target(@Id() id: string, @Input(z.object({ orgId: uuid, count: z.coerce.number().int().min(1).max(100_000) })) b: { orgId: string; count: number }) { return this.catalogue.setTarget(id, b.orgId, b.count) }
  @Post('campaigns') @Roles() @HttpCode(200) addCampaign(@Me() me: Actor, @Input(Campaign) b: z.infer<typeof Campaign>) { return this.secondPerson.change(me, 'campaign', undefined, b, `Campaign ${b.title}${b.rateBps ? ` at ${b.rateBps / 100}% commission` : ''}`) }
  @Put('campaigns/:id') @Roles() @HttpCode(200) editCampaign(@Me() me: Actor, @Id() id: string, @Input(Campaign) b: z.infer<typeof Campaign>) { return this.secondPerson.change(me, 'campaign', id, b, `Campaign ${b.title}, commission ${b.rateBps ? `${b.rateBps / 100}%` : 'back to normal'}`) }
  @Put('products/:id/fulfilment') @Roles() @HttpCode(204) async fulfilment(@Me() me: Actor, @Id() id: string, @Input(z.object({ days: z.coerce.number().int().min(1).max(730).optional(), steps: z.array(text(200)).max(12).default([]) })) b: { days?: number; steps: string[] }) {
    await this.db.system((tx) => must(tx.row(`UPDATE core.products SET delivery_days = $2, delivery_steps = $3 WHERE id = $1 RETURNING id`, [id, b.days ?? null, b.steps]), 'Product'))
  }
  @Put('products/:id/price') @HttpCode(204) price(@Me() me: Actor, @Id() id: string, @Input(z.object({ price: amount, overrideReason: optionalText(500), from: day.optional() })) b: { price: string; overrideReason?: string; from?: string }) { return this.catalogue.changePrice(me, id, b.price, b.overrideReason, b.from) }
  @Put('products/:id/commission') @HttpCode(200) async commission(@Me() me: Actor, @Id() id: string, @Input(z.object({ commission: PolicyInput, overrideReason: optionalText(500), from: day.optional() })) b: { commission: z.infer<typeof PolicyInput>; overrideReason?: string; from?: string }) {
    const { name } = await must(this.read((tx) => tx.row(`SELECT name FROM core.products WHERE id = $1`, [id])), 'Product')
    return this.secondPerson.change(me, 'commission', id, b, `New commission terms for ${name}`)
  }
  @Put('products/:id/supplier') @HttpCode(204) supplier(@Me() me: Actor, @Id() id: string, @Input(z.object({ offerId: z.uuid(), moveExisting: z.boolean(), reason: text(), overrideReason: optionalText(500) })) b: { offerId: string; moveExisting: boolean; reason: string; overrideReason?: string }) { return this.catalogue.replaceSupplier(me, id, b.offerId, b) }

  // Leads
  @Get('leads') leads(@Query(Listing) q: ListOf) {
    return this.read((tx) => tx.rows(`SELECT l.*, p.name AS product_name, p.currency, p.brand_mode, po.name AS partner_name, so.name AS supplier_name, op.id AS deal_id,
      (SELECT coalesce(json_agg(json_build_object('id', x.id, 'ref', x.ref, 'partner', xo.name, 'company', x.company_name, 'status', x.status, 'submitted_at', x.submitted_at)), '[]') FROM core.leads x JOIN core.organizations xo ON xo.id = x.partner_org_id WHERE x.id = ANY (l.conflict_lead_ids)) AS conflicts
      FROM core.leads l JOIN core.products p ON p.id = l.product_id JOIN core.organizations po ON po.id = l.partner_org_id JOIN core.current_sources s ON s.product_id = p.id JOIN core.organizations so ON so.id = s.supplier_org_id LEFT JOIN core.opportunities op ON op.lead_id = l.id
      WHERE concat_ws(' ', l.company_name, l.ref, l.contact_name, po.name, p.name) ILIKE $2 AND ($3 = '' OR l.status = $3)
      ORDER BY l.status IN ('submitted', 'info_requested') DESC, l.submitted_at DESC, l.id LIMIT 200 OFFSET $1`, [offset(q.page, 200), like(q.q), q.status ?? '']))
  }
  @Post('leads') direct(@Me() me: Actor, @Input(Direct) b: z.infer<typeof Direct>) { return this.leadsService.sellDirect(me, b) }
  @Post('enquiries/:id/direct') directEnquiry(@Me() me: Actor, @Id() id: string) { return this.crm.sellDirect(me, id) }
  @Post('leads/:id/clear-conflict') @HttpCode(204) clear(@Me() me: Actor, @Id() id: string, @Input(Reason) b: { reason: string }) { return this.leadsService.clearConflict(me, id, b.reason) }
  @Post('leads/:id/decision') @HttpCode(200) decide(@Me() me: Actor, @Id() id: string, @Input(LeadDecision) b: z.infer<typeof LeadDecision>) { return this.leadsService.decide(me, id, b.decision, b.partnerMessage, b.internalNote) }

  // Deals
  // Customers
  @Get('customers') customers() { return this.accounts.list() }
  @Get('customers/:id') customer(@Me() me: Actor, @Id() id: string) { return this.accounts.one(id, me) }
  @Put('customers/:id/plan') @HttpCode(204) plan(@Me() me: Actor, @Id() id: string, @Input(Plan) b: z.infer<typeof Plan>) { return this.accounts.plan(me, id, b) }

  @Get('deals') deals(@Query(Listing) q: ListOf) {
    return this.read((tx) => tx.rows(`SELECT o.id, o.ref, o.stage_key, o.stage_type, o.workflow, o.created_at, p.name AS product_name, p.brand_mode, l.company_name AS customer_name, l.protected_until, po.name AS partner_name, so.name AS supplier_name
      FROM core.opportunities o JOIN core.products p ON p.id = o.product_id JOIN core.leads l ON l.id = o.lead_id JOIN core.organizations po ON po.id = o.partner_org_id JOIN core.organizations so ON so.id = o.supplier_org_id
      WHERE concat_ws(' ', l.company_name, o.ref, p.name, po.name) ILIKE $2 AND ($3 = '' OR o.stage_type = $3) ORDER BY o.stage_type IN ('won', 'lost'), o.created_at DESC, o.id LIMIT 200 OFFSET $1`, [offset(q.page, 200), like(q.q), q.status ?? '']))
  }
  @Get('deals/:id') deal(@Id() id: string) {
    return this.read(async (tx) => ({
      deal: await must(tx.row(`SELECT o.*, p.name AS product_name, p.brand_mode, p.sales_control, p.currency, p.billing, l.company_name AS customer_name, l.country, l.contact_name, l.contact_email, l.contact_phone, l.requirement, l.protected_until, po.name AS partner_name, o.partner_org_id = core.house() AS direct, so.name AS supplier_name, cp.components, cp.version AS policy_version
        FROM core.opportunities o JOIN core.products p ON p.id = o.product_id JOIN core.leads l ON l.id = o.lead_id JOIN core.organizations po ON po.id = o.partner_org_id JOIN core.organizations so ON so.id = o.supplier_org_id JOIN core.commission_policies cp ON cp.id = l.policy_id WHERE o.id = $1`, [id]), 'Deal'),
      shares: await tx.rows(`SELECT s.*, o.name FROM core.opportunity_shares s JOIN core.organizations o ON o.id = s.partner_org_id WHERE opportunity_id = $1 ORDER BY share_bps DESC`, [id]),
      partners: await tx.rows(`SELECT id, name FROM core.organizations WHERE kind = 'partner' AND status = 'active' AND (id <> core.house() OR id IN (SELECT partner_org_id FROM core.opportunities WHERE id = $1)) ORDER BY name`, [id]),
      events: await tx.rows(`SELECT e.id, e.at, e.type, e.summary, e.actor_kind, e.details, coalesce(u.name, initcap(e.actor_kind)) AS actor, o.name AS actor_org FROM core.domain_events e LEFT JOIN core.users u ON u.id = e.actor_user_id LEFT JOIN core.organizations o ON o.id = e.actor_org_id WHERE e.opportunity_id = $1 ORDER BY e.id DESC`, [id]),
      messages: await tx.rows(`SELECT m.id, c.kind, m.via, m.sender_kind, m.body, m.released_body, m.status, m.findings, m.created_at, coalesce(m.sender_name, u.name) AS sender, o.name AS sender_org FROM core.messages m JOIN core.conversations c ON c.id = m.conversation_id LEFT JOIN core.users u ON u.id = m.user_id LEFT JOIN core.organizations o ON o.id = m.org_id WHERE opportunity_id = $1 ORDER BY m.created_at, m.seq`, [id]),
      activities: await tx.rows(`SELECT a.id, a.kind, a.summary, a.next_step, a.occurred_at, u.name AS author, o.name AS org FROM core.activities a JOIN core.users u ON u.id = a.user_id JOIN core.organizations o ON o.id = a.org_id WHERE opportunity_id = $1 ORDER BY occurred_at DESC`, [id]),
      orders: await tx.rows(`SELECT o.id, o.ref, o.kind, o.billing, o.currency, o.quantity, o.tax_bps, o.status, o.delivered_at, o.periods_billed, o.cancel_reason, p.name AS product_name, e.name AS entity_name FROM core.orders o JOIN core.products p ON p.id = o.product_id JOIN core.legal_entities e ON e.id = o.entity_id WHERE opportunity_id = $1 ORDER BY o.created_at`, [id]),
      invoices: await tx.rows(`SELECT i.*, o.ref AS order_ref FROM core.invoices i JOIN core.orders o ON o.id = i.order_id WHERE o.opportunity_id = $1 ORDER BY i.created_at DESC`, [id]),
      payables: await tx.rows(`SELECT y.*, g.name AS org_name, i.ref AS invoice_ref FROM core.payables y JOIN core.organizations g ON g.id = y.org_id LEFT JOIN core.invoices i ON i.id = y.invoice_id LEFT JOIN core.orders o ON o.id = y.order_id WHERE coalesce(o.opportunity_id, y.opportunity_id) = $1 ORDER BY y.created_at DESC, y.kind`, [id]),
      demos: await tx.rows(`SELECT m.*, u.name AS presenter FROM core.demos m LEFT JOIN core.users u ON u.id = m.presenter_id WHERE m.opportunity_id = $1 ORDER BY m.created_at DESC`, [id]),
      quotes: await tx.rows(`SELECT q.*, u.name AS author FROM core.quotes q JOIN core.users u ON u.id = q.created_by WHERE q.opportunity_id = $1 ORDER BY q.version DESC`, [id]),
      files: await tx.rows(`SELECT f.id, f.purpose, f.label, f.mime, f.size, f.status, f.visible_to, f.created_at, coalesce(o.name, 'Customer') AS org_name FROM core.files f LEFT JOIN core.organizations o ON o.id = f.org_id WHERE f.opportunity_id = $1 ORDER BY f.created_at DESC`, [id]),
      steps: await tx.rows(`SELECT s.*, s.due_on::text AS due_on FROM core.onboarding_steps s JOIN core.orders o ON o.id = s.order_id WHERE o.opportunity_id = $1 ORDER BY s.order_id, s.position`, [id]),
      comments: await tx.rows(`SELECT c.id, c.body, c.created_at, u.name AS author FROM core.comments c JOIN core.users u ON u.id = c.user_id JOIN core.organizations o ON o.id = c.org_id WHERE c.opportunity_id = $1 AND o.kind = 'platform' ORDER BY c.created_at`, [id]),
      tasks: await tx.rows(`SELECT id, kind, title, due_at, dedupe_key FROM core.tasks WHERE opportunity_id = $1 AND org_id IS NULL AND status = 'open' ORDER BY due_at`, [id]),
      milestones: await tx.rows(`SELECT component_key, status, amount_minor, currency FROM core.payables WHERE opportunity_id = $1 AND kind = 'milestone' AND amount_minor > 0`, [id]),
      offer: await tx.row(`SELECT pr.price_minor, p.billing, p.currency, p.max_discount_bps, p.volume_breaks, p.slug, f.pricing_model FROM core.opportunities d JOIN core.products p ON p.id = d.product_id JOIN core.current_prices pr ON pr.product_id = p.id JOIN core.current_sources s ON s.product_id = p.id JOIN core.supplier_offers f ON f.id = s.offer_id WHERE d.id = $1`, [id]),
      options: await tx.rows(`SELECT o.* FROM core.product_options o JOIN core.opportunities d ON d.product_id = o.product_id WHERE d.id = $1 AND o.active ORDER BY o.name`, [id]),
    }))
  }
  @Post('deals/:id/stage') @HttpCode(204) stage(@Me() me: Actor, @Id() id: string, @Input(Stage) b: z.infer<typeof Stage>) { return this.pipeline.moveStage(me, id, b.to, b.evidence, b.exceptionReason) }
  @Post('deals/:id/activities') @HttpCode(204) activity(@Me() me: Actor, @Id() id: string, @Input(Activity) b: z.infer<typeof Activity>) { return this.pipeline.addActivity(me, id, b) }
  @Put('deals/:id/shares') @HttpCode(204) shares(@Me() me: Actor, @Id() id: string, @Input(Shares) b: z.infer<typeof Shares>) { return this.pipeline.setShares(me, id, b.shares, b.reason) }
  @Post('deals/:id/win') win(@Me() me: Actor, @Id() id: string, @Input(Win) b: z.infer<typeof Win>) { return this.orders.win(me, id, b) }
  @Post('deals/:id/orders') addOrder(@Me() me: Actor, @Id() id: string, @Input(MoreOrder) b: z.infer<typeof MoreOrder>) { return this.orders.addOrder(me, id, b) }

  @Post('deals/:id/milestones') @HttpCode(204) milestone(@Me() me: Actor, @Id() id: string, @Input(z.object({ key: text(60) })) b: { key: string }) { return this.payouts.confirmMilestone(me, id, b.key) }

  // Demos, quotes and enquiries across all deals
  @Get('team') team() {
    return this.read((tx) => tx.rows(`SELECT u.id, u.name FROM core.memberships m JOIN core.users u ON u.id = m.user_id JOIN core.organizations o ON o.id = m.org_id WHERE o.kind = 'platform' ORDER BY u.name`))
  }
  @Get('demos') demos(@Query(Listing) q: ListOf) {
    return this.read((tx) => tx.rows(`SELECT m.id, m.ref, m.kind, m.opportunity_id, m.enquiry_id, t.id AS conversation_id, m.status, m.mode, m.place, m.meeting_link, m.starts_at, m.minutes, m.preferred_times, m.focus, m.attendees, m.rating, m.created_at, m.presenter_id, m.contact_name, u.name AS presenter, m.outcome, m.attended, m.questions, m.next_step, m.recording_link, m.feedback, d.ref AS deal_ref, p.name AS product_name, coalesce(l.company_name, m.company_name) AS customer_name, CASE WHEN po.id <> core.house() THEN po.name END AS partner_name, so.name AS supplier_name FROM core.demos m LEFT JOIN core.opportunities d ON d.id = m.opportunity_id LEFT JOIN core.products p ON p.id = coalesce(m.product_id, d.product_id) LEFT JOIN core.leads l ON l.id = d.lead_id LEFT JOIN core.organizations po ON po.id = coalesce(d.partner_org_id, m.partner_org_id) LEFT JOIN core.organizations so ON so.id = d.supplier_org_id LEFT JOIN core.users u ON u.id = m.presenter_id LEFT JOIN core.conversations t ON t.enquiry_id = m.enquiry_id WHERE concat_ws(' ', coalesce(l.company_name, m.company_name), m.ref, m.contact_name, p.name) ILIKE $2 AND ($3 = '' OR m.status = $3) ORDER BY CASE WHEN m.status IN ('requested', 'scheduled', 'confirmed') THEN 0 ELSE 1 END, coalesce(m.starts_at, m.created_at) LIMIT 300 OFFSET $1`, [offset(q.page, 300), like(q.q), q.status ?? '']))
  }
  @Get('quotes') quoteList(@Query(Listing) q: ListOf) {
    return this.read((tx) => tx.rows(`SELECT q.id, q.ref, q.version, q.opportunity_id, q.status, q.currency, q.base_minor, q.discount_bps, q.tax_bps, q.approval_reasons, q.lines, q.scope, q.terms, q.valid_until, q.created_at, q.accepted_name, q.accepted_at, q.decline_reason, l.company_name AS customer_name, l.country, p.name AS product_name, o.name AS org_name, u.name AS author, (SELECT rate_bps FROM core.tax_rates t WHERE t.country = l.country) AS usual_tax_bps
      FROM core.quotes q JOIN core.opportunities d ON d.id = q.opportunity_id JOIN core.leads l ON l.id = d.lead_id JOIN core.products p ON p.id = d.product_id JOIN core.organizations o ON o.id = q.org_id JOIN core.users u ON u.id = q.created_by WHERE concat_ws(' ', l.company_name, q.ref, p.name, o.name) ILIKE $2 AND ($3 = '' OR q.status = $3) ORDER BY q.status = 'waiting_approval' DESC, q.created_at DESC LIMIT 200 OFFSET $1`, [offset(q.page, 200), like(q.q), q.status ?? '']))
  }
  @Post('quotes/:id/decision') @HttpCode(204) decideQuote(@Me() me: Actor, @Id() id: string, @Input(QuoteDecision) b: z.infer<typeof QuoteDecision>) { return this.quotes.decide(me, id, b) }
  @Get('enquiries') enquiries(@Query(Listing) q: ListOf) {
    return this.read(async (tx) => ({
      enquiries: await tx.rows(`SELECT e.*, p.name AS product_name, o.name AS partner_name, c.name AS referred_by, l.campaign, t.id AS conversation_id FROM core.enquiries e LEFT JOIN core.conversations t ON t.enquiry_id = e.id JOIN core.products p ON p.id = e.product_id LEFT JOIN core.organizations o ON o.id = e.partner_org_id LEFT JOIN core.customers c ON c.id = e.referred_by_customer_id LEFT JOIN core.referral_links l ON l.id = e.link_id WHERE concat_ws(' ', e.company_name, e.ref, e.contact_name, p.name, o.name) ILIKE $2 AND ($3 = '' OR (e.partner_org_id IS NULL) = ($3 = 'waiting')) ORDER BY e.partner_org_id IS NULL DESC, e.created_at DESC LIMIT 200 OFFSET $1`, [offset(q.page, 200), like(q.q), q.status ?? '']),
      partners: await tx.rows(`SELECT ps.product_id, o.id, o.name, o.country, o.coverage, st.won FROM core.partnerships ps JOIN core.organizations o ON o.id = ps.partner_org_id JOIN core.partner_stats st ON st.partner_org_id = o.id WHERE ps.status = 'approved' AND o.status = 'active' ORDER BY st.won DESC, o.name`),
    }))
  }
  @Post('enquiries/:id/partner') @HttpCode(204) assignEnquiry(@Me() me: Actor, @Id() id: string, @Input(z.object({ partnerOrgId: uuid })) b: { partnerOrgId: string }) { return this.crm.assignEnquiry(me, id, b.partnerOrgId) }

  // Orders and money
  @Post('orders/:id/delivered') @HttpCode(204) delivered(@Me() me: Actor, @Id() id: string, @Input(z.object({ note: optionalText() })) b: { note?: string }) { return this.orders.confirmDelivery(me, id, b.note) }
  @Post('orders/:id/cancel') @HttpCode(204) cancel(@Me() me: Actor, @Id() id: string, @Input(Reason) b: { reason: string }) { return this.orders.cancel(me, id, b.reason) }
  @Post('orders/:id/link') link(@Me() me: Actor, @Id() id: string) { return this.orders.newCustomerLink(me, id) }
  @Post('invoices/:id/payment') @Roles('finance') @HttpCode(200) async manual(@Me() me: Actor, @Id() id: string, @Input(Manual) b: z.infer<typeof Manual>) {
    const { currency } = await this.invoice(id)
    return { result: await this.payments.receive({ provider: 'bank_transfer', providerRef: b.bankReference, invoiceId: id, amountMinor: money(b.amount, currency), feeMinor: money(b.fee, currency), currency }, me) }
  }
  @Post('invoices/:id/refund') @Roles('finance') @HttpCode(200) async refund(@Me() me: Actor, @Id() id: string, @Input(z.object({ amount, reason: text() })) b: { amount: string; reason: string }) {
    const { currency, ref } = await this.invoice(id)
    return this.secondPerson.change(me, 'refund', id, { amountMinor: String(money(b.amount, currency)), reason: b.reason }, `Refund of ${currency} ${b.amount} on invoice ${ref}`)
  }
  /** The customer's bank took the money back. Works like a refund, plus the bank's own fee. */
  @Post('invoices/:id/chargeback') @Roles('finance') @HttpCode(204) async chargeback(@Me() me: Actor, @Id() id: string, @Input(z.object({ amount, fee: amount.default('0'), reason: text() })) b: { amount: string; fee: string; reason: string }) {
    const { currency } = await this.invoice(id)
    await this.payments.refund(me, id, money(b.amount, currency), b.reason, { feeMinor: money(b.fee, currency) })
  }
  private invoice(id: string) { return must(this.read((tx) => tx.row(`SELECT currency, ref FROM core.invoices WHERE id = $1`, [id])), 'Invoice') }

  @Get('money') money(@Query(z.object({ payouts: Paging.shape.page, invoices: Paging.shape.page })) q: { payouts?: number; invoices?: number }) {
    return this.read(async (tx) => ({
      balances: await this.balances(tx),
      ready: await tx.rows(`SELECT o.id AS org_id, o.name, o.kind, e.code AS entity, y.currency, sum(y.amount_minor)::bigint AS amount, count(*)::int AS items FROM core.payables y JOIN core.organizations o ON o.id = y.org_id JOIN core.legal_entities e ON e.id = y.entity_id WHERE y.status = 'payable' GROUP BY o.id, o.name, o.kind, e.code, y.currency ORDER BY o.name`),
      payouts: await tx.rows(`SELECT p.*, o.name AS org_name, o.kind, e.code AS entity FROM core.payouts p JOIN core.organizations o ON o.id = p.org_id JOIN core.legal_entities e ON e.id = p.entity_id ORDER BY p.status = 'processing' DESC, p.created_at DESC LIMIT 100 OFFSET $1`, [offset(q.payouts, 100)]),
      invoices: await tx.rows(`SELECT i.*, o.opportunity_id, c.name AS customer_name, p.name AS product_name FROM core.invoices i JOIN core.orders o ON o.id = i.order_id JOIN core.customers c ON c.id = o.customer_id JOIN core.products p ON p.id = o.product_id ORDER BY i.status = 'open' DESC, i.created_at DESC LIMIT 100 OFFSET $1`, [offset(q.invoices, 100)]),
    }))
  }
  @Post('payables/:id/hold') @Roles('finance') @HttpCode(204) hold(@Me() me: Actor, @Id() id: string, @Input(z.object({ status: z.enum(['on_hold', 'disputed', 'resume']), reason: text() })) b: { status: 'on_hold' | 'disputed' | 'resume'; reason: string }) { return this.payouts.setHold(me, id, b.status, b.reason) }
  @Post('payouts') @Roles('finance') batch(@Me() me: Actor) { return this.payouts.createBatch(me) }
  @Post('payouts/:id/settle') @Roles('finance') @HttpCode(204) settle(@Me() me: Actor, @Id() id: string, @Input(Settle) b: z.infer<typeof Settle>) { return this.payouts.settle(me, id, b) }

}
