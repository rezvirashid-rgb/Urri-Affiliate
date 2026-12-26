import { RuleError } from '../shared/core.ts'
import { fromXlsx } from '../insights/xlsx.ts'
import { GrowthService } from './growth.service.ts'
import type { Tx } from '@app/db'
import { ORG_ROLES } from '@app/domain'
import { Controller, Delete, Get, HttpCode, Inject, Post, Put, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import { FilesService } from '../files/files.service.ts'
import { PARTNER_TYPES } from '../identity/identity.controller.ts'
import { IdentityService } from '../identity/identity.service.ts'
import { type Actor, Clock, Db, must, toJson } from '../shared/core.ts'
import { Audience, bps, Can, country, email, Id, Input, link, Me, optionalText, tags, text, uuid, when } from '../shared/http.ts'
import { stageOf, TICKET_KINDS, TicketsService } from '../support/tickets.service.ts'
import { AccountService } from './account.service.ts'
import { OrganizationService } from './organization.service.ts'

export const Upload = z.object({ label: text(200), mime: text(120), data: z.string().min(1, 'Choose a file').max(14_500_000, 'Files can be up to 10 MB') })
const Profile = z.object({
  website: optionalText(200), about: optionalText(), industries: tags.default([]), segments: tags.default([]), coverage: z.array(country).max(250).default([]),
  partnerType: z.enum(PARTNER_TYPES).optional(), publicProfile: z.boolean().default(false),
  legalName: optionalText(200), businessType: optionalText(60), contactEmail: email.or(z.literal('')).optional().transform((v) => v || undefined), contactPhone: optionalText(40), address: optionalText(300), representativeName: optionalText(120), representativeRole: optionalText(120),
})
export const PayoutAccount = z.object({ method: z.enum(['bank', 'mobile_wallet']), holder: text(120), institution: text(120), country, accountNumber: z.string().trim().regex(/^[A-Za-z0-9 -]{5,40}$/, 'Enter a valid account number').transform((v) => v.replace(/[ -]/g, '')), routing: optionalText(60) })
export const priority = z.enum(['low', 'normal', 'high']).default('normal')
export const Task = z.object({ title: text(200), notes: optionalText(), priority, dueAt: when, assigneeId: uuid.optional(), dealId: uuid.optional(), prospectId: uuid.optional(), leadId: uuid.optional() })
export const Done = z.object({ evidence: optionalText() })
const Ticket = z.object({ kind: z.enum(TICKET_KINDS), subject: text(200), body: text(5000), priority, dealId: uuid.optional(), orderId: uuid.optional(), productId: uuid.optional(), leadId: uuid.optional(), payableId: uuid.optional(), appealsId: uuid.optional() })

/** What a partner manages about itself. Reads use the partner's own views. */
const optionalId = z.uuid().or(z.literal('')).optional().transform((v) => v || undefined)
const Group = z.object({ name: text(80), leaderId: optionalId, parentId: optionalId, kind: z.enum(['department', 'branch', 'team']).default('team') })
const Permissions = z.array(z.string().max(20)).max(20).default([])
const CustomRole = z.object({ name: text(60), actions: Permissions })
const Incentive = z.object({ name: text(120), metric: z.enum(['referrals', 'wins']), target: z.coerce.number().int().min(1).max(100_000), reward: text(300), startsOn: z.iso.date('Choose a start date'), endsOn: z.iso.date('Choose an end date') })
@Audience('partner') @Controller('account')
export class AccountController {
  constructor(@Inject(Db) private db: Db, @Inject(AccountService) private accounts: AccountService, @Inject(IdentityService) private identity: IdentityService, @Inject(FilesService) private files: FilesService, @Inject(TicketsService) private tickets: TicketsService, @Inject(Clock) private clock: Clock, @Inject(OrganizationService) private organization: OrganizationService, @Inject(GrowthService) private growth: GrowthService) {}
  private read<T>(me: Actor, work: (tx: Tx, api: string) => Promise<T>) { return this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => work(tx, 'partner_api')) }

  @Get('incentives') incentives(@Me() me: Actor) { return this.growth.incentives(me) }
  @Post('incentives') @HttpCode(204) addIncentive(@Me() me: Actor, @Input(Incentive) b: z.infer<typeof Incentive>) { return this.growth.addIncentive(me, b) }
  @Delete('incentives/:id') @HttpCode(204) stopIncentive(@Me() me: Actor, @Id() id: string) { return this.growth.stopIncentive(me, id) }
  @Get('transfers') transfers(@Me() me: Actor) { return this.growth.transfers(me) }
  @Post('transfers') @HttpCode(204) askTransfer(@Me() me: Actor, @Input(z.object({ code: text(40), reason: text(500) })) b: { code: string; reason: string }) { return this.growth.askTransfer(me, b.code, b.reason) }
  @Delete('transfers/:id') @HttpCode(204) withdrawTransfer(@Me() me: Actor, @Id() id: string) { return this.growth.withdrawTransfer(me, id) }
  @Post('transfers/:id') @Can('team') @HttpCode(204) answerTransfer(@Me() me: Actor, @Id() id: string, @Input(z.object({ accept: z.boolean() })) b: { accept: boolean }) { return this.growth.answerTransfer(me, id, b.accept) }

  @Get() account(@Me() me: Actor) {
    return this.read(me, async (tx, api) => ({
      account: await tx.row(`SELECT * FROM ${api}.account`), documents: await tx.rows(`SELECT id, label, created_at FROM ${api}.files WHERE mine AND purpose = 'verification' ORDER BY created_at DESC`),
      payoutAccounts: await tx.rows(`SELECT * FROM ${api}.payout_accounts ORDER BY created_at DESC`),
    }))
  }
  /** What stands in the way of closing the account. */
  /** Turns an Excel file into text, so it is checked the same way as a pasted list. */
  @Post('excel') @HttpCode(200) excel(@Input(z.object({ data: z.string().min(1).max(1_400_000, 'Keep the file under 1 MB') })) b: { data: string }) {
    try { return { sheet: fromXlsx(Buffer.from(b.data, 'base64')) } } catch (e) { throw new RuleError((e as Error).message) }
  }
  @Get('document-requests') @Can('account') documentRequests(@Me() me: Actor) { return this.db.system((tx) => tx.rows(`SELECT label, note, due_on::text, due_on < $2::date AS late FROM core.document_requests WHERE org_id = $1 AND done_at IS NULL ORDER BY due_on`, [me.orgId, this.clock.now()])) }
  @Get('blockers') @Can('account') blockers(@Me() me: Actor) {
    return this.read(me, async (tx, api) => ({
      deals: await tx.rows(`SELECT ref, customer_name FROM ${api}.deals WHERE stage_type NOT IN ('won', 'lost') ORDER BY created_at`),
      referrals: (await tx.row(`SELECT count(*)::int AS n FROM ${api}.leads WHERE status IN ('submitted', 'info_requested')`))!.n,
      unpaid: await tx.rows(`SELECT currency, sum(amount_minor)::bigint AS amount FROM ${api}.earnings WHERE status NOT IN ('paid', 'reversed', 'clawed_back') GROUP BY currency HAVING sum(amount_minor) <> 0 ORDER BY currency`),
      requests: (await tx.row(`SELECT count(*)::int AS n FROM ${api}.tickets WHERE status NOT IN ('resolved', 'closed')`))!.n,
    }))
  }
  @Get('checklist') checklist(@Me() me: Actor) { return this.accounts.checklist(me) }
  @Get('terms') terms(@Me() me: Actor) { return this.accounts.terms(me) }
  @Post('terms') @Can('account') @HttpCode(204) acceptTerms(@Me() me: Actor, @Input(z.object({ accept: z.literal(true, { message: 'Tick the box to accept' }) })) _: unknown) { return this.accounts.acceptTerms(me) }
  @Get('progress') progress(@Me() me: Actor) { return this.accounts.progress(me) }
  @Put() @Can('account') @HttpCode(204) profile(@Me() me: Actor, @Input(Profile) b: z.infer<typeof Profile>) { return this.accounts.updateProfile(me, b) }
  @Post('reactivation') @Can('account') @HttpCode(204) async reactivation(@Me() me: Actor, @Input(z.object({ reason: text(500), file: Upload.omit({ label: true }).optional() })) b: { reason: string; file?: { mime: string; data: string } }) {
    if (b.file) await this.accounts.submitVerification(me, { ...b.file, label: 'Sent with a reactivation request' })
    return this.identity.ask(me, 'reactivation', b.reason)
  }
  @Post('closing') @Can('account') @HttpCode(204) closing(@Me() me: Actor, @Input(z.object({ reason: text(500) })) b: { reason: string }) { return this.identity.ask(me, 'closing', b.reason) }
  @Delete('closing') @Can('account') @HttpCode(204) keep(@Me() me: Actor) { return this.identity.keepAccount(me) }
  @Post('verification') @Can('account') verification(@Me() me: Actor, @Input(Upload.extend({ expiresOn: z.iso.date().optional() })) b: z.infer<typeof Upload> & { expiresOn?: string }) { return this.accounts.submitVerification(me, b) }
  @Get('organization') @Can('account') async organizationPage(@Me() me: Actor) {
    return { contacts: await this.organization.contacts(me.orgId), conversion: (await this.organization.conversion(me.orgId)) ?? null,
      documents: await this.db.system((tx) => tx.rows(`SELECT id, label, created_at, expires_on::text, replaced_at IS NOT NULL AS replaced, expires_on < $2::date AS expired FROM core.files WHERE org_id = $1 AND purpose = 'verification' ORDER BY replaced_at IS NOT NULL, created_at DESC`, [me.orgId, this.clock.now()])) }
  }
  @Post('contacts') @Can('account') @HttpCode(204) addContact(@Me() me: Actor, @Input(z.object({ purpose: z.enum(['finance', 'operations', 'legal']), name: text(120), email, phone: optionalText(40) })) b: { purpose: 'finance' | 'operations' | 'legal'; name: string; email: string; phone?: string }) { return this.organization.addContact(me, b) }
  @Delete('contacts/:id') @Can('account') @HttpCode(204) removeContact(@Me() me: Actor, @Id() id: string) { return this.organization.removeContact(me, id) }
  @Post('conversion') @Can('account') @HttpCode(204) convert(@Me() me: Actor, @Input(z.object({ name: text(200), country })) b: { name: string; country: string }) { return this.organization.requestConversion(me, b.name, b.country) }
  @Get('export-all') @Can('account') async exportAll(@Me() me: Actor, @Res() res: Response) {
    // The reader's own views decide what is included, so nothing of another organization or person can slip in.
    const data = await this.read(me, async (tx, api) => {
      const all: Record<string, unknown> = { account: await tx.row(`SELECT * FROM ${api}.account`) }
      for (const view of ['prospects', 'leads', 'deals', 'quotes', 'orders', 'sales', 'earnings', 'payouts', 'member_shares', 'member_payments', 'tickets', 'ticket_messages', 'campaigns']) all[view] = await tx.rows(`SELECT * FROM ${api}.${view}`)
      return all
    })
    const members = await this.db.system((tx) => tx.rows(`SELECT u.name, u.email, m.role, m.status, m.joined_at FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = $1 ORDER BY m.joined_at`, [me.orgId]))
    res.set({ 'content-type': 'application/json; charset=utf-8', 'content-disposition': 'attachment; filename="account-data.json"', 'cache-control': 'private, no-store' }).send(toJson({ ...data, members, contacts: await this.organization.contacts(me.orgId) }))
  }

  @Get('team') team(@Me() me: Actor) {
    return this.read(me, async (tx, api) => ({
      members: await tx.rows(`SELECT * FROM ${api}.team ORDER BY joined_at`), invites: await tx.rows(`SELECT * FROM ${api}.invites WHERE expires_at > now() ORDER BY created_at DESC`),
      roles: Object.entries(ORG_ROLES[me.kind]).map(([key, r]) => ({ key, label: r.label, can: r.can })),
      subPartners: await tx.rows(`SELECT * FROM partner_api.sub_partners ORDER BY name`),
      teams: me.kind === 'partner' ? await tx.rows(`SELECT * FROM partner_api.teams ORDER BY name`) : [],
      customRoles: await this.db.system((s) => s.rows(`SELECT r.id, r.name, r.actions, (SELECT count(*)::int FROM core.memberships m WHERE m.custom_role_id = r.id) AS people FROM core.custom_roles r WHERE r.org_id = $1 ORDER BY r.name`, [me.orgId])),
      products: await tx.rows(`SELECT id, name FROM partner_api.products WHERE partnership_status = 'approved' ORDER BY name`),
      memberSees: me.kind === 'partner' ? (await this.db.system((s) => s.row(`SELECT member_sees FROM core.organizations WHERE id = $1`, [me.orgId])))?.member_sees : undefined,
    }))
  }
  @Post('leave') @Audience('partner') @HttpCode(204) leave(@Me() me: Actor, @Input(z.object({ password: text(200) })) b: { password: string }) { return this.identity.leave(me, b.password) }
  @Get('team/history') @Can('team') history(@Me() me: Actor) { return this.identity.history(me) }
  @Post('team/invite-list') @Can('team') @HttpCode(200) inviteList(@Me() me: Actor, @Input(z.object({ sheet: text(20_000), send: z.boolean() })) b: { sheet: string; send: boolean }) { return this.identity.inviteList(me, b.sheet, b.send) }
  @Post('roles') @Can('team') @HttpCode(204) addRole(@Me() me: Actor, @Input(CustomRole) b: z.infer<typeof CustomRole>) { return this.identity.saveRole(me, b) }
  @Put('roles/:id') @Can('team') @HttpCode(204) editRole(@Me() me: Actor, @Id() id: string, @Input(CustomRole) b: z.infer<typeof CustomRole>) { return this.identity.saveRole(me, { id, ...b }) }
  @Post('roles/:id/delete') @Can('team') @HttpCode(204) dropRole(@Me() me: Actor, @Id() id: string, @Input(z.object({ replacement: optionalText(40) })) b: { replacement?: string }) { return this.identity.removeRole(me, id, b.replacement) }
  @Put('team/:id/custom-role') @Can('team') @HttpCode(204) giveRole(@Me() me: Actor, @Id() id: string, @Input(z.object({ role: text(40) })) b: { role: string }) { return this.identity.giveRole(me, id, b.role) }
  @Put('team/:id/exceptions') @Can('team') @HttpCode(204) exceptions(@Me() me: Actor, @Id() id: string, @Input(z.object({ granted: Permissions, removed: Permissions })) b: { granted: string[]; removed: string[] }) { return this.identity.setExceptions(me, id, b.granted, b.removed) }
  @Put('teams/:id/products') @Can('team') @HttpCode(204) teamProducts(@Me() me: Actor, @Id() id: string, @Input(z.object({ productIds: z.array(uuid).max(200).default([]) })) b: { productIds: string[] }) { return this.identity.setTeamProducts(me, id, b.productIds) }
  @Post('team/invites') @Can('team') invite(@Me() me: Actor, @Input(z.object({ email: z.preprocess((v) => v || undefined, email.optional()), mobile: optionalText(40), role: text(40), validDays: z.coerce.number().int().min(1).max(30).optional() })) b: { email?: string; mobile?: string; role: string; validDays?: number }) { return this.identity.invite(me, b) }
  @Post('team/partners') @Can('team') invitePartner(@Me() me: Actor, @Input(z.object({ email, overrideBps: bps.max(5000, 'Up to 50%') })) b: { email: string; overrideBps: number }) { return this.identity.invite(me, { ...b, role: 'admin' }) }
  @Delete('team/invites/:id') @Can('team') @HttpCode(204) cancelInvite(@Me() me: Actor, @Id() id: string) { return this.identity.cancelInvite(me, id) }
  @Put('team/:id') @Can('team') @HttpCode(204) role(@Me() me: Actor, @Id() id: string, @Input(z.object({ role: text(40) })) b: { role: string }) { return this.identity.setRole(me, id, b.role) }
  @Put('team/:id/status') @Can('team') @HttpCode(204) suspend(@Me() me: Actor, @Id() id: string, @Input(z.object({ status: z.enum(['active', 'suspended']) })) b: { status: 'active' | 'suspended' }) { return this.identity.setMemberStatus(me, id, b.status) }
  @Put('team/:id/group') @Can('team') @HttpCode(204) move(@Me() me: Actor, @Id() id: string, @Input(z.object({ teamId: uuid.or(z.literal('')).optional() })) b: { teamId?: string }) { return this.identity.setTeam(me, id, b.teamId || null) }
  @Post('teams') @Audience('partner') @Can('team') @HttpCode(204) addGroup(@Me() me: Actor, @Input(Group) b: z.infer<typeof Group>) { return this.identity.saveTeam(me, b) }
  @Put('teams/:id') @Audience('partner') @Can('team') @HttpCode(204) editGroup(@Me() me: Actor, @Id() id: string, @Input(Group) b: z.infer<typeof Group>) { return this.identity.saveTeam(me, { ...b, id }) }
  @Delete('teams/:id') @Audience('partner') @Can('team') @HttpCode(204) removeGroup(@Me() me: Actor, @Id() id: string) { return this.identity.removeTeam(me, id) }
  @Put('visibility') @Audience('partner') @Can('team') @HttpCode(204) visibility(@Me() me: Actor, @Input(z.object({ memberSees: z.enum(['own', 'team', 'all']) })) b: { memberSees: 'own' | 'team' | 'all' }) { return this.identity.setVisibility(me, b.memberSees) }
  @Delete('team/:id') @Can('team') @HttpCode(204) remove(@Me() me: Actor, @Id() id: string) { return this.identity.setRole(me, id, null) }

  @Get('integrations') @Can('account') integrations(@Me() me: Actor) { return this.read(me, async (tx, api) => ({ keys: await tx.rows(`SELECT * FROM ${api}.api_keys ORDER BY created_at DESC`), webhooks: await tx.rows(`SELECT * FROM ${api}.webhooks ORDER BY created_at DESC`), allowed: (await tx.row(`SELECT api_access FROM ${api}.account`))?.api_access ?? false })) }
  @Post('api-keys') @Can('account') key(@Me() me: Actor, @Input(z.object({ name: text(80), test: z.boolean().optional() })) b: { name: string; test?: boolean }) { return this.identity.createKey(me, b.name, b.test) }
  @Delete('api-keys/:id') @Can('account') @HttpCode(204) revoke(@Me() me: Actor, @Id() id: string) { return this.identity.revokeKey(me, id) }
  @Post('webhooks') @Can('account') webhook(@Me() me: Actor, @Input(z.object({ url: link })) b: { url: string }) { return this.accounts.addWebhook(me, b.url) }
  @Put('webhooks/:id') @Can('account') @HttpCode(204) setWebhook(@Me() me: Actor, @Id() id: string, @Input(z.object({ active: z.boolean() })) b: { active: boolean }) { return this.accounts.setWebhook(me, id, b.active) }

  @Post('payout-accounts') @Can('account') @HttpCode(204) payoutAccount(@Me() me: Actor, @Input(PayoutAccount) b: z.infer<typeof PayoutAccount>) { return this.accounts.addPayoutAccount(me, b) }
  @Put('payout-schedule') @Can('pay') @HttpCode(204) schedule(@Me() me: Actor, @Input(z.object({ schedule: z.enum(['automatic', 'on_request']) })) b: { schedule: 'automatic' | 'on_request' }) { return this.accounts.setSchedule(me, b.schedule) }
  @Post('payout-requests') @Can('pay') @HttpCode(204) request(@Me() me: Actor, @Input(z.object({ currency: z.string().length(3).optional(), accountId: uuid.optional() })) b: { currency?: string; accountId?: string }) { return this.accounts.requestPayout(me, b) }
  @Delete('payout-requests/:id') @Can('pay') @HttpCode(204) cancelRequest(@Me() me: Actor, @Id() id: string) { return this.accounts.cancelWithdrawal(me, id) }
  @Put('payout-accounts/:id/default') @Can('account') @HttpCode(204) defaultAccount(@Me() me: Actor, @Id() id: string) { return this.accounts.setDefaultAccount(me, id) }
  @Delete('payout-accounts/:id') @Can('account') @HttpCode(204) removeAccount(@Me() me: Actor, @Id() id: string) { return this.accounts.removeAccount(me, id) }

  @Get('files/:id') async file(@Me() me: Actor, @Id() id: string, @Res() res: Response) { this.files.send(res, await this.files.open(id, () => this.read(me, (tx, api) => tx.row(`SELECT id FROM ${api}.files WHERE id = $1`, [id])))) }

  @Get('tasks') tasks(@Me() me: Actor) { return this.read(me, async (tx, api) => ({ tasks: await tx.rows(`SELECT t.*, d.customer_name FROM ${api}.tasks t LEFT JOIN ${api}.deals d ON d.id = t.opportunity_id ORDER BY t.due_at`), team: await tx.rows(`SELECT id, name FROM ${api}.team ORDER BY name`) })) }
  @Post('tasks') @HttpCode(204) addTask(@Me() me: Actor, @Input(Task) b: z.infer<typeof Task>) { return this.accounts.addTask(me, b) }
  @Post('tasks/:id/done') @HttpCode(204) done(@Me() me: Actor, @Id() id: string, @Input(Done) b: z.infer<typeof Done>) { return this.accounts.finishTask(me, id, b.evidence) }
  @Post('tasks/:id/reopen') @HttpCode(204) reopenTask(@Me() me: Actor, @Id() id: string) { return this.accounts.reopenTask(me, id) }
  @Post('deals/:id/comments') @Can('deals') @HttpCode(204) comment(@Me() me: Actor, @Id() id: string, @Input(z.object({ body: text(5000) })) b: { body: string }) { return this.accounts.addComment(me, id, b.body) }

  @Get('tickets') ticketList(@Me() me: Actor) { return this.read(me, (tx, api) => tx.rows(`SELECT * FROM ${api}.tickets ORDER BY status = 'resolved', created_at DESC LIMIT 200`)) }
  @Post('tickets') openTicket(@Me() me: Actor, @Input(Ticket) b: z.infer<typeof Ticket>) { return this.tickets.open(me, b) }
  @Get('tickets/:id') ticket(@Me() me: Actor, @Id() id: string) {
    return this.read(me, async (tx, api) => {
      const t = await must(tx.row(`SELECT * FROM ${api}.tickets WHERE id = $1`, [id]), 'Ticket'), now = this.clock.now(), stage = stageOf(t, now)
      return { ticket: { ...t, stage, can_reopen: stage === 'resolved' && !!t.mine && t.kind !== 'appeal', can_escalate: t.status !== 'resolved' && !t.escalated_at && new Date(t.due_at) < now },
        files: await tx.rows(`SELECT id, label, size, created_at FROM ${api}.files WHERE ticket_id = $1 ORDER BY created_at`, [id]),
        messages: await tx.rows(`SELECT * FROM ${api}.ticket_messages WHERE ticket_id = $1 ORDER BY created_at`, [id]) }
    })
  }
  @Post('tickets/:id/files') attach(@Me() me: Actor, @Id() id: string, @Input(Upload) b: z.infer<typeof Upload>) { return this.tickets.attach(me, id, b) }
  @Post('tickets/:id/escalate') @HttpCode(204) raise(@Me() me: Actor, @Id() id: string) { return this.tickets.raise(me, id) }
  @Post('tickets/:id/reopen') @HttpCode(204) reopen(@Me() me: Actor, @Id() id: string, @Input(z.object({ body: text(5000) })) b: { body: string }) { return this.tickets.reopen(me, id, b.body) }
  @Post('tickets/:id/messages') reply(@Me() me: Actor, @Id() id: string, @Input(z.object({ body: text(5000) })) b: { body: string }) { return this.tickets.reply(me, id, b.body) }
}
