import type { Tx } from '@app/db'
import { WORKFLOW_TEMPLATES } from '@app/domain'
import { Controller, Get, HttpCode, Inject, Post, Put } from '@nestjs/common'
import { z } from 'zod'
import { OrdersService } from '../billing/orders.service.ts'
import { PaymentsService } from '../billing/payments.service.ts'
import { PayoutsService } from '../billing/payouts.service.ts'
import { CatalogueService } from '../catalogue/catalogue.service.ts'
import { money, PolicyInput } from '../catalogue/policy.ts'
import { IdentityService } from '../identity/identity.service.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { PipelineService } from '../pipeline/pipeline.service.ts'
import { type Actor, Db, must } from '../shared/core.ts'
import { SweepService } from '../sweep.service.ts'
import { amount, Audience, bps, country, Id, Input, Me, optionalText, Roles, text } from '../shared/http.ts'
import { Activity, Message, Stage } from './partner.controller.ts'

const Reason = z.object({ reason: text() })
const Product = z.object({
  offerId: z.uuid(), name: text(120), summary: text(300), description: text(5000), brandMode: z.enum(['platform', 'supplier']), salesControl: z.enum(['shared', 'partner_led', 'supplier_led']),
  workflow: z.enum(['subscription', 'project', 'goods', 'referral']), price: amount.optional(), commission: PolicyInput, overrideReason: optionalText(500),
})
const Checklist = z.object({ filesRebranded: z.boolean(), metadataRemoved: z.boolean(), neutralDemoAddress: z.boolean(), noCompanyLinks: z.boolean() }).partial().transform((c) => ({ filesRebranded: false, metadataRemoved: false, neutralDemoAddress: false, noCompanyLinks: false, ...c }))
const LeadDecision = z.object({ decision: z.enum(['accepted', 'rejected', 'info_requested']), partnerMessage: optionalText(), internalNote: optionalText() })
const Shares = z.object({ shares: z.array(z.object({ partnerOrgId: z.uuid(), role: text(100), shareBps: bps })).min(1).max(10), reason: text() })
const Win = z.object({ quantity: z.number().int().min(1).max(1_000_000), taxBps: bps })
const MoreOrder = Win.extend({ productId: z.uuid(), kind: z.enum(['upsell', 'cross_sell']) })
const Manual = z.object({ amount, bankReference: text(120), fee: amount.default('0') })
const Settle = z.discriminatedUnion('status', [z.object({ status: z.literal('paid'), bankReference: text(120) }), z.object({ status: z.literal('failed'), note: text() })])

/** The platform team's workspace. Everything here sees both sides. */
@Audience('platform') @Controller('desk')
export class DeskController {
  constructor(@Inject(Db) private db: Db, @Inject(IdentityService) private identity: IdentityService, @Inject(CatalogueService) private catalogue: CatalogueService, @Inject(LeadsService) private leadsService: LeadsService,
    @Inject(PipelineService) private pipeline: PipelineService, @Inject(OrdersService) private orders: OrdersService, @Inject(PaymentsService) private payments: PaymentsService, @Inject(PayoutsService) private payouts: PayoutsService, @Inject(SweepService) private sweeper: SweepService) {}
  private read<T>(work: (tx: Tx) => Promise<T>) { return this.db.system(work) }

  @Get('home') home() {
    return this.read(async (tx) => ({
      tasks: await tx.rows(`SELECT * FROM core.tasks WHERE status = 'open' AND org_id IS NULL ORDER BY due_at`),
      counts: await tx.row(`SELECT (SELECT count(*)::int FROM core.organizations WHERE status = 'pending') AS pending_orgs, (SELECT count(*)::int FROM core.supplier_offers WHERE status = 'submitted') AS pending_offers,
        (SELECT count(*)::int FROM core.partnerships WHERE status = 'applied') AS pending_partnerships, (SELECT count(*)::int FROM core.leads WHERE status IN ('submitted', 'info_requested')) AS open_leads,
        (SELECT count(*)::int FROM core.messages WHERE status = 'held') AS held_messages, (SELECT count(*)::int FROM core.opportunities WHERE stage_type NOT IN ('won', 'lost')) AS active_deals`),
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
      organizations: await tx.rows(`SELECT o.id, o.ref, o.kind, o.name, o.country, o.website, o.industries, o.about, o.status, o.created_at, u.name AS contact, u.email FROM core.organizations o JOIN LATERAL (SELECT u.name, u.email FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = o.id ORDER BY m.role = 'admin' DESC, m.joined_at LIMIT 1) u ON true WHERE o.kind <> 'platform' ORDER BY o.status = 'pending' DESC, o.created_at DESC`),
      offers: await tx.rows(`SELECT f.*, o.name AS supplier_name, c.name AS category, c.must_disclose_supplier, EXISTS (SELECT 1 FROM core.current_sources s WHERE s.offer_id = f.id) AS in_use FROM core.supplier_offers f JOIN core.organizations o ON o.id = f.supplier_org_id JOIN core.categories c ON c.id = f.category_id ORDER BY f.status = 'submitted' DESC, f.created_at DESC`),
      partnerships: await tx.rows(`SELECT ps.id, ps.status, ps.pitch, ps.applied_at, ps.agreement_version, o.name AS partner_name, o.country, o.industries, p.name AS product_name FROM core.partnerships ps JOIN core.organizations o ON o.id = ps.partner_org_id JOIN core.products p ON p.id = ps.product_id ORDER BY ps.status = 'applied' DESC, ps.applied_at DESC`),
    }))
  }
  @Post('organizations/:id/approve') @Roles() @HttpCode(204) approveOrg(@Me() me: Actor, @Id() id: string) { return this.identity.setOrgStatus(me, id, 'active') }
  @Post('organizations/:id/suspend') @Roles() @HttpCode(204) suspendOrg(@Me() me: Actor, @Id() id: string, @Input(Reason) b: { reason: string }) { return this.identity.setOrgStatus(me, id, 'suspended', b.reason) }
  @Post('offers/:id/approve') @HttpCode(204) approveOffer(@Me() me: Actor, @Id() id: string) { return this.catalogue.decideOffer(me, id, 'approved') }
  @Post('offers/:id/reject') @HttpCode(204) rejectOffer(@Me() me: Actor, @Id() id: string, @Input(Reason) b: { reason: string }) { return this.catalogue.decideOffer(me, id, 'rejected', b.reason) }
  @Post('partnerships/:id/decision') @HttpCode(204) partnership(@Me() me: Actor, @Id() id: string, @Input(z.object({ status: z.enum(['approved', 'rejected', 'suspended']) })) b: { status: 'approved' | 'rejected' | 'suspended' }) { return this.catalogue.decidePartnership(me, id, b.status) }

  // Products
  @Get('products') products() {
    return this.read(async (tx) => ({
      products: await tx.rows(`SELECT p.*, c.name AS category, pr.price_minor, pr.version AS price_version, pol.components, pol.version AS policy_version, f.id AS offer_id, f.ref AS offer_ref, f.pricing_model, f.net_price_minor, f.total_commission_bps, o.name AS supplier_name
        FROM core.products p JOIN core.categories c ON c.id = p.category_id JOIN core.current_prices pr ON pr.product_id = p.id JOIN core.current_policies pol ON pol.product_id = p.id JOIN core.current_sources s ON s.product_id = p.id JOIN core.supplier_offers f ON f.id = s.offer_id JOIN core.organizations o ON o.id = f.supplier_org_id ORDER BY p.created_at DESC`),
      workflows: Object.entries(WORKFLOW_TEMPLATES).map(([key, w]) => ({ key, name: w.name })),
      categories: await tx.rows(`SELECT c.*, coalesce(array_agg(cc.country::text) FILTER (WHERE cc.country IS NOT NULL), '{}') AS countries FROM core.categories c LEFT JOIN core.category_countries cc ON cc.category_id = c.id GROUP BY c.id ORDER BY c.name`),
    }))
  }
  @Post('products') createProduct(@Me() me: Actor, @Input(Product) b: z.infer<typeof Product>) { return this.catalogue.createProduct(me, b) }
  @Post('products/:id/publish') @HttpCode(204) publish(@Me() me: Actor, @Id() id: string, @Input(Checklist) b: z.infer<typeof Checklist>) { return this.catalogue.publish(me, id, b) }
  @Post('products/:id/pause') @HttpCode(204) pause(@Me() me: Actor, @Id() id: string) { return this.catalogue.pause(me, id) }
  @Put('products/:id/price') @HttpCode(204) price(@Me() me: Actor, @Id() id: string, @Input(z.object({ price: amount, overrideReason: optionalText(500) })) b: { price: string; overrideReason?: string }) { return this.catalogue.changePrice(me, id, b.price, b.overrideReason) }
  @Put('products/:id/commission') @HttpCode(204) commission(@Me() me: Actor, @Id() id: string, @Input(z.object({ commission: PolicyInput, overrideReason: optionalText(500) })) b: { commission: z.infer<typeof PolicyInput>; overrideReason?: string }) { return this.catalogue.changeCommission(me, id, b.commission, b.overrideReason) }
  @Put('products/:id/supplier') @HttpCode(204) supplier(@Me() me: Actor, @Id() id: string, @Input(z.object({ offerId: z.uuid(), moveExisting: z.boolean(), reason: text(), overrideReason: optionalText(500) })) b: { offerId: string; moveExisting: boolean; reason: string; overrideReason?: string }) { return this.catalogue.replaceSupplier(me, id, b.offerId, b) }
  @Post('categories/:id/countries') @Roles() @HttpCode(204) allow(@Me() me: Actor, @Id() id: string, @Input(z.object({ country, legalNote: text() })) b: { country: string; legalNote: string }) { return this.catalogue.allowCountry(me, id, b.country, b.legalNote) }

  // Leads
  @Get('leads') leads() {
    return this.read((tx) => tx.rows(`SELECT l.*, p.name AS product_name, p.currency, p.brand_mode, po.name AS partner_name, so.name AS supplier_name, op.id AS deal_id,
      (SELECT coalesce(json_agg(json_build_object('id', x.id, 'ref', x.ref, 'partner', xo.name, 'company', x.company_name, 'status', x.status, 'submitted_at', x.submitted_at)), '[]') FROM core.leads x JOIN core.organizations xo ON xo.id = x.partner_org_id WHERE x.id = ANY (l.conflict_lead_ids)) AS conflicts
      FROM core.leads l JOIN core.products p ON p.id = l.product_id JOIN core.organizations po ON po.id = l.partner_org_id JOIN core.current_sources s ON s.product_id = p.id JOIN core.organizations so ON so.id = s.supplier_org_id LEFT JOIN core.opportunities op ON op.lead_id = l.id
      ORDER BY l.status IN ('submitted', 'info_requested') DESC, l.submitted_at DESC LIMIT 200`))
  }
  @Post('leads/:id/clear-conflict') @HttpCode(204) clear(@Me() me: Actor, @Id() id: string, @Input(Reason) b: { reason: string }) { return this.leadsService.clearConflict(me, id, b.reason) }
  @Post('leads/:id/decision') @HttpCode(200) decide(@Me() me: Actor, @Id() id: string, @Input(LeadDecision) b: z.infer<typeof LeadDecision>) { return this.leadsService.decide(me, id, b.decision, b.partnerMessage, b.internalNote) }

  // Deals
  @Get('deals') deals() {
    return this.read((tx) => tx.rows(`SELECT o.id, o.ref, o.stage_key, o.stage_type, o.workflow, o.created_at, p.name AS product_name, p.brand_mode, l.company_name AS customer_name, l.protected_until, po.name AS partner_name, so.name AS supplier_name
      FROM core.opportunities o JOIN core.products p ON p.id = o.product_id JOIN core.leads l ON l.id = o.lead_id JOIN core.organizations po ON po.id = o.partner_org_id JOIN core.organizations so ON so.id = o.supplier_org_id ORDER BY o.stage_type IN ('won', 'lost'), o.created_at DESC LIMIT 200`))
  }
  @Get('deals/:id') deal(@Id() id: string) {
    return this.read(async (tx) => ({
      deal: await must(tx.row(`SELECT o.*, p.name AS product_name, p.brand_mode, p.sales_control, p.currency, p.billing, l.company_name AS customer_name, l.country, l.contact_name, l.contact_email, l.contact_phone, l.requirement, l.protected_until, po.name AS partner_name, so.name AS supplier_name, cp.components, cp.version AS policy_version
        FROM core.opportunities o JOIN core.products p ON p.id = o.product_id JOIN core.leads l ON l.id = o.lead_id JOIN core.organizations po ON po.id = o.partner_org_id JOIN core.organizations so ON so.id = o.supplier_org_id JOIN core.commission_policies cp ON cp.id = l.policy_id WHERE o.id = $1`, [id]), 'Deal'),
      shares: await tx.rows(`SELECT s.*, o.name FROM core.opportunity_shares s JOIN core.organizations o ON o.id = s.partner_org_id WHERE opportunity_id = $1 ORDER BY share_bps DESC`, [id]),
      partners: await tx.rows(`SELECT id, name FROM core.organizations WHERE kind = 'partner' AND status = 'active' ORDER BY name`),
      events: await tx.rows(`SELECT e.id, e.at, e.type, e.summary, e.actor_kind, e.details, coalesce(u.name, initcap(e.actor_kind)) AS actor, o.name AS actor_org FROM core.domain_events e LEFT JOIN core.users u ON u.id = e.actor_user_id LEFT JOIN core.organizations o ON o.id = e.actor_org_id WHERE e.opportunity_id = $1 ORDER BY e.id DESC`, [id]),
      messages: await tx.rows(`SELECT m.id, m.sender_kind, m.body, m.released_body, m.status, m.findings, m.created_at, u.name AS sender, o.name AS sender_org FROM core.messages m JOIN core.users u ON u.id = m.user_id JOIN core.organizations o ON o.id = m.org_id WHERE opportunity_id = $1 ORDER BY m.created_at`, [id]),
      activities: await tx.rows(`SELECT a.id, a.kind, a.summary, a.next_step, a.occurred_at, u.name AS author, o.name AS org FROM core.activities a JOIN core.users u ON u.id = a.user_id JOIN core.organizations o ON o.id = a.org_id WHERE opportunity_id = $1 ORDER BY occurred_at DESC`, [id]),
      orders: await tx.rows(`SELECT o.id, o.ref, o.kind, o.billing, o.currency, o.quantity, o.tax_bps, o.status, o.delivered_at, o.periods_billed, o.cancel_reason, p.name AS product_name, e.name AS entity_name FROM core.orders o JOIN core.products p ON p.id = o.product_id JOIN core.legal_entities e ON e.id = o.entity_id WHERE opportunity_id = $1 ORDER BY o.created_at`, [id]),
      invoices: await tx.rows(`SELECT i.*, o.ref AS order_ref FROM core.invoices i JOIN core.orders o ON o.id = i.order_id WHERE o.opportunity_id = $1 ORDER BY i.created_at DESC`, [id]),
      payables: await tx.rows(`SELECT y.*, g.name AS org_name, i.ref AS invoice_ref FROM core.payables y JOIN core.organizations g ON g.id = y.org_id LEFT JOIN core.invoices i ON i.id = y.invoice_id LEFT JOIN core.orders o ON o.id = y.order_id WHERE coalesce(o.opportunity_id, y.opportunity_id) = $1 ORDER BY y.created_at DESC, y.kind`, [id]),
    }))
  }
  @Post('deals/:id/stage') @HttpCode(204) stage(@Me() me: Actor, @Id() id: string, @Input(Stage) b: z.infer<typeof Stage>) { return this.pipeline.moveStage(me, id, b.to, b.evidence) }
  @Post('deals/:id/activities') @HttpCode(204) activity(@Me() me: Actor, @Id() id: string, @Input(Activity) b: z.infer<typeof Activity>) { return this.pipeline.addActivity(me, id, b) }
  @Post('deals/:id/messages') message(@Me() me: Actor, @Id() id: string, @Input(Message) b: z.infer<typeof Message>) { return this.pipeline.sendMessage(me, id, b.body) }
  @Put('deals/:id/shares') @HttpCode(204) shares(@Me() me: Actor, @Id() id: string, @Input(Shares) b: z.infer<typeof Shares>) { return this.pipeline.setShares(me, id, b.shares, b.reason) }
  @Post('deals/:id/win') win(@Me() me: Actor, @Id() id: string, @Input(Win) b: z.infer<typeof Win>) { return this.orders.win(me, id, b) }
  @Post('deals/:id/orders') addOrder(@Me() me: Actor, @Id() id: string, @Input(MoreOrder) b: z.infer<typeof MoreOrder>) { return this.orders.addOrder(me, id, b) }

  // Held messages
  @Get('messages') held() {
    return this.read((tx) => tx.rows(`SELECT m.id, m.opportunity_id, m.sender_kind, m.body, m.findings, m.created_at, u.name AS sender, o.name AS sender_org, d.ref AS deal_ref, p.name AS product_name, p.brand_mode FROM core.messages m JOIN core.users u ON u.id = m.user_id JOIN core.organizations o ON o.id = m.org_id JOIN core.opportunities d ON d.id = m.opportunity_id JOIN core.products p ON p.id = d.product_id WHERE m.status = 'held' ORDER BY m.created_at`))
  }
  @Post('messages/:id/release') @HttpCode(204) release(@Me() me: Actor, @Id() id: string, @Input(z.object({ body: optionalText(5000) })) b: { body?: string }) { return this.pipeline.reviewMessage(me, id, 'release', b.body) }
  @Post('messages/:id/block') @HttpCode(204) block(@Me() me: Actor, @Id() id: string) { return this.pipeline.reviewMessage(me, id, 'block') }

  // Orders and money
  @Post('orders/:id/delivered') @HttpCode(204) delivered(@Me() me: Actor, @Id() id: string, @Input(z.object({ note: optionalText() })) b: { note?: string }) { return this.orders.confirmDelivery(me, id, b.note) }
  @Post('orders/:id/cancel') @HttpCode(204) cancel(@Me() me: Actor, @Id() id: string, @Input(Reason) b: { reason: string }) { return this.orders.cancel(me, id, b.reason) }
  @Post('orders/:id/link') link(@Me() me: Actor, @Id() id: string) { return this.orders.newCustomerLink(me, id) }
  @Post('invoices/:id/payment') @Roles('finance') @HttpCode(200) async manual(@Me() me: Actor, @Id() id: string, @Input(Manual) b: z.infer<typeof Manual>) {
    const { currency } = await this.invoice(id)
    return { result: await this.payments.receive({ provider: 'bank_transfer', providerRef: b.bankReference, invoiceId: id, amountMinor: money(b.amount, currency), feeMinor: money(b.fee, currency), currency }, me) }
  }
  @Post('invoices/:id/refund') @Roles('finance') @HttpCode(204) async refund(@Me() me: Actor, @Id() id: string, @Input(z.object({ amount, reason: text() })) b: { amount: string; reason: string }) {
    await this.payments.refund(me, id, money(b.amount, (await this.invoice(id)).currency), b.reason)
  }
  private invoice(id: string) { return must(this.read((tx) => tx.row(`SELECT currency FROM core.invoices WHERE id = $1`, [id])), 'Invoice') }

  @Get('money') money() {
    return this.read(async (tx) => ({
      balances: await this.balances(tx),
      ready: await tx.rows(`SELECT o.id AS org_id, o.name, o.kind, e.code AS entity, y.currency, sum(y.amount_minor)::bigint AS amount, count(*)::int AS items FROM core.payables y JOIN core.organizations o ON o.id = y.org_id JOIN core.legal_entities e ON e.id = y.entity_id WHERE y.status = 'payable' GROUP BY o.id, o.name, o.kind, e.code, y.currency ORDER BY o.name`),
      payouts: await tx.rows(`SELECT p.*, o.name AS org_name, o.kind, e.code AS entity FROM core.payouts p JOIN core.organizations o ON o.id = p.org_id JOIN core.legal_entities e ON e.id = p.entity_id ORDER BY p.status = 'processing' DESC, p.created_at DESC LIMIT 100`),
      invoices: await tx.rows(`SELECT i.*, o.opportunity_id, c.name AS customer_name, p.name AS product_name FROM core.invoices i JOIN core.orders o ON o.id = i.order_id JOIN core.customers c ON c.id = o.customer_id JOIN core.products p ON p.id = o.product_id ORDER BY i.status = 'open' DESC, i.created_at DESC LIMIT 100`),
    }))
  }
  @Post('payables/:id/hold') @Roles('finance') @HttpCode(204) hold(@Me() me: Actor, @Id() id: string, @Input(z.object({ status: z.enum(['on_hold', 'disputed', 'resume']), reason: text() })) b: { status: 'on_hold' | 'disputed' | 'resume'; reason: string }) { return this.payouts.setHold(me, id, b.status, b.reason) }
  @Post('payouts') @Roles('finance') batch(@Me() me: Actor) { return this.payouts.createBatch(me) }
  @Post('payouts/:id/settle') @Roles('finance') @HttpCode(204) settle(@Me() me: Actor, @Id() id: string, @Input(Settle) b: z.infer<typeof Settle>) { return this.payouts.settle(me, id, b) }

  // Administration
  @Get('audit') audit() {
    return this.read((tx) => tx.rows(`SELECT e.id, e.at, e.type, e.summary, e.details, e.subject_type, e.opportunity_id, coalesce(u.name, initcap(e.actor_kind)) AS actor, o.name AS actor_org FROM core.domain_events e LEFT JOIN core.users u ON u.id = e.actor_user_id LEFT JOIN core.organizations o ON o.id = e.actor_org_id ORDER BY e.id DESC LIMIT 200`))
  }
  @Get('settings') settings() { return this.read((tx) => tx.rows(`SELECT * FROM core.settings ORDER BY position`)) }
  @Put('settings') @Roles() @HttpCode(204) setSetting(@Me() me: Actor, @Input(z.object({ key: text(60), value: z.number().int().min(0).max(100_000) })) b: { key: string; value: number }) { return this.catalogue.changeSetting(me, b.key, b.value) }
  @Post('tasks/:id/done') @HttpCode(204) async done(@Id() id: string) { await must(this.read((tx) => tx.row(`UPDATE core.tasks SET status = 'done' WHERE id = $1 AND org_id IS NULL RETURNING id`, [id])), 'Task') }
  @Post('sweep') @Roles() @HttpCode(200) sweep() { return this.sweeper.run() }
}
