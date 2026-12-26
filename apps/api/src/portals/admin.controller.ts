import type { Tx } from '@app/db'
import { ORG_ROLES } from '@app/domain'
import { Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import { Done, Task } from '../account/account.controller.ts'
import { AccountService } from '../account/account.service.ts'
import { AdminService } from '../admin/admin.service.ts'
import { CatalogueService } from '../catalogue/catalogue.service.ts'
import { ListingService } from '../catalogue/listing.service.ts'
import { FilesService } from '../files/files.service.ts'
import { IdentityService } from '../identity/identity.service.ts'
import { type Actor, Db, must, RuleError, notify, recordEvent } from '../shared/core.ts'
import { amount, Audience, bps, country, currency, email, Id, Input, Me, offset, like, Listing, Paging, optionalText, Query, Roles, text, uuid } from '../shared/http.ts'
import { SweepService } from '../sweep.service.ts'
import { TicketsService } from '../support/tickets.service.ts'

const Plan = z.object({ id: uuid.optional(), name: text(60), monthly: amount, currency, maxProducts: z.number().int().min(1).nullable().default(null), maxTeam: z.number().int().min(1).nullable().default(null), apiAccess: z.boolean().default(false), active: z.boolean().default(true) })
const Category = z.object({ id: uuid.optional(), name: text(80), regulated: z.boolean().default(false), mustDisclose: z.boolean().default(false), active: z.boolean().default(true) })
const TicketUpdate = z.object({ priority: z.enum(['low', 'normal', 'high']).optional(), assigneeId: uuid.optional(), shareWithPartner: z.boolean().optional(), investigating: z.boolean().optional() })

/** Support, checks and the rules of the marketplace. */
@Audience('platform') @Controller('desk')
export class AdminController {
  constructor(@Inject(Db) private db: Db, @Inject(AdminService) private admin: AdminService, @Inject(AccountService) private accounts: AccountService, @Inject(IdentityService) private identity: IdentityService, @Inject(TicketsService) private tickets: TicketsService,
    @Inject(FilesService) private files: FilesService, @Inject(CatalogueService) private catalogue: CatalogueService, @Inject(ListingService) private listing: ListingService, @Inject(SweepService) private sweeper: SweepService) {}
  private read<T>(work: (tx: Tx) => Promise<T>) { return this.db.system(work) }

  // Organizations
  @Get('organizations/:id') organization(@Id() id: string) {
    return this.read(async (tx) => ({
      organization: await must(tx.row(`SELECT o.*, l.name AS lead_partner, coalesce(o.plan_id, (SELECT d.id FROM core.plans d WHERE d.kind = o.kind AND d.is_default)) AS plan FROM core.organizations o LEFT JOIN core.organizations l ON l.id = o.lead_partner_id WHERE o.id = $1 AND o.id <> core.house() AND o.kind <> 'supplier'`, [id]), 'Organization'),
      members: await tx.rows(`SELECT u.id, u.name, u.email, u.phone, u.email_verified_at IS NOT NULL AS email_verified, u.totp_on, m.role, m.joined_at FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = $1 ORDER BY m.joined_at`, [id]),
      documents: await tx.rows(`SELECT id, label, mime, size, created_at FROM core.files WHERE org_id = $1 AND purpose = 'verification' ORDER BY created_at DESC`, [id]),
      payoutAccounts: await tx.rows(`SELECT id, method, holder, institution, country, hint, status, created_at FROM core.payout_accounts WHERE org_id = $1 AND status <> 'replaced' ORDER BY created_at DESC`, [id]),
      plans: await tx.rows(`SELECT p.* FROM core.plans p JOIN core.organizations o ON o.kind = p.kind WHERE o.id = $1 AND p.active ORDER BY monthly_minor`, [id]), stats: await tx.row(`SELECT * FROM core.partner_stats WHERE partner_org_id = $1`, [id]),
      products: await tx.rows(`SELECT p.id, p.name, ps.status FROM core.partnerships ps JOIN core.products p ON p.id = ps.product_id WHERE ps.partner_org_id = $1 ORDER BY p.name`, [id]),
      results: await tx.rows(`SELECT r.ref, c.title, u.name AS person, r.score_bps, r.passed, r.taken_at FROM core.course_results r JOIN core.courses c ON c.id = r.course_id JOIN core.users u ON u.id = r.user_id WHERE r.org_id = $1 ORDER BY r.taken_at DESC LIMIT 20`, [id]),
      // What the account has asked the team to decide, in its own words.
      asked: await tx.rows(`SELECT title FROM core.tasks WHERE status = 'open' AND kind IN ('close_account', 'review_reactivation') AND split_part(dedupe_key, ':', 2) = $1`, [id]),
      subPartners: await tx.rows(`SELECT id, name, override_bps FROM core.organizations WHERE lead_partner_id = $1 ORDER BY name`, [id]),
      tickets: await tx.rows(`SELECT id, ref, kind, subject, status, created_at FROM core.tickets WHERE org_id = $1 ORDER BY created_at DESC LIMIT 20`, [id]),
    }))
  }
  @Post('organizations/:id/ownership') @HttpCode(204) async ownership(@Me() me: Actor, @Id() id: string, @Input(z.object({ status: z.enum(['approved', 'rejected']), note: optionalText(500) })) b: { status: 'approved' | 'rejected'; note?: string }) {
    if (b.status === 'rejected' && !b.note) throw new RuleError('Tell them why')
    await this.db.system(async (tx) => {
      await must(tx.row(`UPDATE core.organizations SET ownership = $2, ownership_note = $3 WHERE id = $1 AND ownership IS NOT NULL RETURNING id`, [id, b.status, b.note ?? null]), 'Organization account')
      await recordEvent(tx, me, { type: `ownership.${b.status}`, subject: ['organization', id], partnerOrgId: id, summary: `Ownership ${b.status}` })
      await notify(tx, { orgId: id, action: 'account', title: b.status === 'approved' ? 'Ownership of your organization is approved' : `Ownership was not approved: ${b.note}`, place: 'account', email: true })
    })
  }
  @Post('organizations/:id/document-requests') @HttpCode(204) async askDocument(@Me() me: Actor, @Id() id: string, @Input(z.object({ label: text(200), dueOn: z.iso.date(), note: optionalText(500) })) b: { label: string; dueOn: string; note?: string }) {
    await this.db.system(async (tx) => {
      await tx.rows(`INSERT INTO core.document_requests (org_id, label, note, due_on, requested_by, created_at) VALUES ($1, $2, $3, $4, $5, now())`, [id, b.label, b.note ?? null, b.dueOn, me.userId])
      await recordEvent(tx, me, { type: 'organization.document_asked', subject: ['organization', id], partnerOrgId: id, summary: `Document asked for: ${b.label}` })
      await notify(tx, { orgId: id, action: 'account', title: `Please send us: ${b.label}, by ${b.dueOn}`, place: 'account', email: true })
    })
  }
  @Post('organizations/:id/verification') @HttpCode(204) verify(@Me() me: Actor, @Id() id: string, @Input(z.object({ status: z.enum(['verified', 'rejected']), note: optionalText(500) })) b: { status: 'verified' | 'rejected'; note?: string }) { return this.admin.decideVerification(me, id, b.status, b.note) }
  @Put('organizations/:id/terms') @Roles('finance') @HttpCode(204) terms(@Me() me: Actor, @Id() id: string, @Input(z.object({ planId: uuid, withholdingBps: bps })) b: { planId: string; withholdingBps: number }) { return this.admin.setTerms(me, id, b) }
  @Post('payout-accounts/:id/decision') @Roles('finance') @HttpCode(204) decideAccount(@Me() me: Actor, @Id() id: string, @Input(z.object({ status: z.enum(['verified', 'rejected']) })) b: { status: 'verified' | 'rejected' }) { return this.accounts.decidePayoutAccount(me, id, b.status) }
  @Post('payout-accounts/:id/reveal') @Roles('finance') @HttpCode(200) reveal(@Me() me: Actor, @Id() id: string) { return this.accounts.revealPayoutAccount(me, id) }

  // Support, disputes and appeals
  @Get('tickets') ticketList(@Query(z.object({ status: z.enum(['open', 'resolved']).catch('open'), page: Paging.shape.page, q: Listing.shape.q })) q: { status: string; page?: number; q?: string }) {
    return this.read(async (tx) => ({
      tickets: await tx.rows(`SELECT t.id, t.ref, t.kind, t.subject, t.priority, t.status, t.opened_by, t.due_at, t.created_at, t.resolved_at, coalesce(o.name, c.name) AS opener, a.name AS assignee, d.ref AS deal_ref FROM core.tickets t LEFT JOIN core.organizations o ON o.id = t.org_id LEFT JOIN core.customers c ON c.id = t.customer_id LEFT JOIN core.users a ON a.id = t.assignee_id LEFT JOIN core.opportunities d ON d.id = t.opportunity_id
        WHERE (t.status = 'resolved') = ($1 = 'resolved') AND concat_ws(' ', t.subject, t.ref, o.name, c.name, d.ref) ILIKE $3 ORDER BY t.priority = 'high' DESC, t.due_at, t.id LIMIT 200 OFFSET $2`, [q.status, offset(q.page, 200), like(q.q)]),
      held: await tx.rows(`SELECT m.id, m.ticket_id, m.sender_kind, m.body, m.created_at, t.ref, o.name AS sender_org FROM core.ticket_messages m JOIN core.tickets t ON t.id = m.ticket_id LEFT JOIN core.organizations o ON o.id = m.org_id WHERE m.status = 'held' ORDER BY m.created_at`),
      files: await tx.rows(`SELECT f.id, f.label, f.purpose, f.mime, f.size, f.visible_to, f.created_at, o.name AS org_name, d.id AS deal_id, d.ref AS deal_ref, p.brand_mode FROM core.files f JOIN core.opportunities d ON d.id = f.opportunity_id JOIN core.products p ON p.id = d.product_id LEFT JOIN core.organizations o ON o.id = f.org_id WHERE f.status = 'held' ORDER BY f.created_at`),
    }))
  }
  @Get('tickets/:id') ticket(@Id() id: string) {
    return this.read(async (tx) => ({
      ticket: await must(tx.row(`SELECT t.*, coalesce(o.name, c.name) AS opener, d.ref AS deal_ref, p.name AS product_name, p.brand_mode, pt.name AS partner_name, su.name AS supplier_name, y.amount_minor, y.currency, y.status AS payable_status, ap.ref AS appeals_ref FROM core.tickets t LEFT JOIN core.organizations o ON o.id = t.org_id LEFT JOIN core.customers c ON c.id = t.customer_id
        LEFT JOIN core.opportunities d ON d.id = t.opportunity_id LEFT JOIN core.products p ON p.id = d.product_id LEFT JOIN core.organizations pt ON pt.id = d.partner_org_id LEFT JOIN core.organizations su ON su.id = d.supplier_org_id LEFT JOIN core.payables y ON y.id = t.payable_id LEFT JOIN core.tickets ap ON ap.id = t.appeals_id WHERE t.id = $1`, [id]), 'Ticket'),
      files: await tx.rows(`SELECT id, label, size, created_at FROM core.files WHERE ticket_id = $1 ORDER BY created_at`, [id]),
      messages: await tx.rows(`SELECT m.*, coalesce(u.name, 'Customer') AS sender FROM core.ticket_messages m LEFT JOIN core.users u ON u.id = m.user_id WHERE m.ticket_id = $1 ORDER BY m.created_at`, [id]), team: await this.team(tx),
    }))
  }
  @Post('tickets/:id/messages') reply(@Me() me: Actor, @Id() id: string, @Input(z.object({ body: text(5000), internal: z.boolean().default(false) })) b: { body: string; internal: boolean }) { return this.tickets.reply(me, id, b.body, b.internal) }
  @Put('tickets/:id') @HttpCode(204) updateTicket(@Me() me: Actor, @Id() id: string, @Input(TicketUpdate) b: z.infer<typeof TicketUpdate>) { return this.tickets.update(me, id, b) }
  @Post('tickets/:id/resolve') @HttpCode(204) resolve(@Me() me: Actor, @Id() id: string, @Input(z.object({ resolution: text() })) b: { resolution: string }) { return this.tickets.resolve(me, id, b.resolution) }
  @Post('ticket-messages/:id/release') @HttpCode(204) releaseReply(@Me() me: Actor, @Id() id: string, @Input(z.object({ body: optionalText(5000) })) b: { body?: string }) { return this.tickets.reviewReply(me, id, 'release', b.body) }
  @Post('ticket-messages/:id/block') @HttpCode(204) blockReply(@Me() me: Actor, @Id() id: string) { return this.tickets.reviewReply(me, id, 'block') }

  @Get('files/:id') async file(@Id() id: string, @Res() res: Response) { this.files.send(res, await this.files.open(id, async () => ({ id }))) }
  @Post('files/:id/release') @HttpCode(204) releaseFile(@Me() me: Actor, @Id() id: string) { return this.files.review(me, id, 'release') }
  @Post('files/:id/block') @HttpCode(204) blockFile(@Me() me: Actor, @Id() id: string) { return this.files.review(me, id, 'block') }

  // Work of the desk itself
  @Post('tasks') @HttpCode(204) addTask(@Me() me: Actor, @Input(Task) b: z.infer<typeof Task>) { return this.accounts.addTask(me, b) }
  @Post('tasks/:id/done') @HttpCode(204) done(@Me() me: Actor, @Id() id: string, @Input(Done) b: z.infer<typeof Done>) { return this.accounts.finishTask(me, id, b.evidence) }
  @Post('tasks/:id/reopen') @HttpCode(204) reopenTask(@Me() me: Actor, @Id() id: string) { return this.accounts.reopenTask(me, id) }
  @Post('deals/:id/comments') @HttpCode(204) comment(@Me() me: Actor, @Id() id: string, @Input(z.object({ body: text(5000) })) b: { body: string }) { return this.accounts.addComment(me, id, b.body) }
  private team(tx: Tx) { return tx.rows(`SELECT u.id, u.name, u.email, m.role, m.joined_at FROM core.memberships m JOIN core.users u ON u.id = m.user_id JOIN core.organizations o ON o.id = m.org_id WHERE o.kind = 'platform' ORDER BY u.name`) }

  // Rules
  @Get('admin') rules() {
    return this.read(async (tx) => ({
      settings: await tx.rows(`SELECT * FROM core.settings ORDER BY position`), plans: await tx.rows(`SELECT p.*, (SELECT count(*)::int FROM core.organizations o WHERE o.plan_id = p.id OR (o.plan_id IS NULL AND p.is_default AND o.kind = p.kind)) AS members FROM core.plans p ORDER BY kind, monthly_minor`),
      taxRates: await tx.rows(`SELECT * FROM core.tax_rates ORDER BY country`), currencies: await tx.rows(`SELECT * FROM core.currency_rules ORDER BY currency`), templates: await tx.rows(`SELECT * FROM core.message_templates ORDER BY label`),
      categories: await tx.rows(`SELECT c.*, coalesce(array_agg(cc.country::text) FILTER (WHERE cc.country IS NOT NULL), '{}') AS countries FROM core.categories c LEFT JOIN core.category_countries cc ON cc.category_id = c.id GROUP BY c.id ORDER BY c.name`),
      workflows: await tx.rows(`SELECT key, name, stages, created_at FROM core.workflow_templates ORDER BY name`), entities: await tx.rows(`SELECT * FROM core.legal_entities ORDER BY code`),
      team: await this.team(tx), invites: await tx.rows(`SELECT l.id, l.email, l.role, l.expires_at FROM core.access_links l JOIN core.organizations o ON o.id = l.org_id WHERE o.kind = 'platform' AND l.kind = 'invite' AND l.used_at IS NULL AND l.expires_at > now()`),
      roles: Object.entries(ORG_ROLES.platform).map(([key, r]) => ({ key, label: r.label })),
      // The text can hold a customer's private link, so only the envelope is listed.
      outbox: await tx.rows(`SELECT b.id, b.channel, b.recipient, b.subject, b.status, b.attempts, b.error, b.created_at, b.sent_at FROM core.outbox b ORDER BY b.status = 'failed' DESC, b.created_at DESC LIMIT 60`),
    }))
  }
  @Post('plans') @Roles() @HttpCode(204) plan(@Me() me: Actor, @Input(Plan) b: z.infer<typeof Plan>) { return this.admin.savePlan(me, b) }
  @Post('tax-rates') @Roles('finance') @HttpCode(204) tax(@Me() me: Actor, @Input(z.object({ country, rateBps: bps, note: text(300) })) b: { country: string; rateBps: number; note: string }) { return this.admin.saveTaxRate(me, b) }
  @Delete('tax-rates/:country') @Roles('finance') @HttpCode(204) removeTax(@Me() me: Actor, @Param('country') c: string) { return this.admin.removeTaxRate(me, c) }
  @Post('payout-minimums') @Roles('finance') @HttpCode(204) minimum(@Me() me: Actor, @Input(z.object({ currency, minimum: amount })) b: { currency: string; minimum: string }) { return this.admin.saveMinimum(me, b.currency, b.minimum) }
  @Put('templates/:key') @Roles() @HttpCode(204) template(@Me() me: Actor, @Param('key') key: string, @Input(z.object({ subject: text(200), body: text(5000) })) b: { subject: string; body: string }) { return this.admin.saveTemplate(me, key, b.subject, b.body) }
  @Post('outbox/:id/retry') @HttpCode(204) retry(@Id() id: string) { return this.admin.retry(id) }
  @Post('categories') @Roles() @HttpCode(204) category(@Me() me: Actor, @Input(Category) b: z.infer<typeof Category>) { return this.listing.saveCategory(me, b) }
  @Post('categories/:id/countries') @Roles() @HttpCode(204) allow(@Me() me: Actor, @Id() id: string, @Input(z.object({ country, legalNote: text() })) b: { country: string; legalNote: string }) { return this.catalogue.allowCountry(me, id, b.country, b.legalNote) }
  @Post('staff') @Roles() invite(@Me() me: Actor, @Input(z.object({ email, role: text(40) })) b: { email: string; role: string }) { return this.identity.invite(me, b) }
  @Delete('staff/invites/:id') @Roles() @HttpCode(204) cancelInvite(@Me() me: Actor, @Id() id: string) { return this.identity.cancelInvite(me, id) }
  @Put('staff/:id') @Roles() @HttpCode(204) role(@Me() me: Actor, @Id() id: string, @Input(z.object({ role: text(40) })) b: { role: string }) { return this.identity.setRole(me, id, b.role) }
  @Delete('staff/:id') @Roles() @HttpCode(204) remove(@Me() me: Actor, @Id() id: string) { return this.identity.setRole(me, id, null) }

  @Post('users/:id/two-step/reset') @Roles() @HttpCode(204) resetTwoStep(@Me() me: Actor, @Id() id: string, @Input(z.object({ reason: text(500) })) b: { reason: string }) { return this.identity.resetTwoStep(me, id, b.reason) }
  @Get('audit') audit(@Query(z.object({ type: z.string().trim().max(60).optional(), page: Paging.shape.page })) q: { type?: string; page?: number }) {
    return this.read((tx) => tx.rows(`SELECT e.id, e.at, e.type, e.summary, e.details, e.subject_type, e.opportunity_id, coalesce(u.name, initcap(e.actor_kind)) AS actor, o.name AS actor_org FROM core.domain_events e LEFT JOIN core.users u ON u.id = e.actor_user_id LEFT JOIN core.organizations o ON o.id = e.actor_org_id WHERE $1::text IS NULL OR starts_with(e.type, $1) ORDER BY e.id DESC LIMIT 200 OFFSET $2`, [q.type || null, offset(q.page, 200)]))
  }
  @Get('settings') settings() { return this.read((tx) => tx.rows(`SELECT * FROM core.settings ORDER BY position`)) }
  @Put('settings') @Roles() @HttpCode(204) setSetting(@Me() me: Actor, @Input(z.object({ key: text(60), value: z.number().int().min(0).max(100_000) })) b: { key: string; value: number }) { return this.catalogue.changeSetting(me, b.key, b.value) }
  @Get('jobs') jobs() { return this.read((tx) => tx.rows(`SELECT name, last_run, last_ok, failures, error FROM core.job_runs ORDER BY failures DESC, name`)) }
  @Post('sweep') @Roles() @HttpCode(200) sweep() { return this.sweeper.run() }
}
