import { randomBytes } from 'node:crypto'
import type { Tx } from '@app/db'
import { addDays, formatMoney } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { FilesService, type Upload } from '../files/files.service.ts'
import { planOf } from '../identity/identity.service.ts'
import { type Actor, Clock, closeTask, Db, must, notify, openTask, recordEvent, requireActive, RuleError, setting } from '../shared/core.ts'
import { seal, unseal } from '../shared/secrets.ts'

export interface ProfileInput { legalName?: string; businessType?: string; contactEmail?: string; contactPhone?: string; address?: string; representativeName?: string; representativeRole?: string; website?: string; about?: string; industries: string[]; segments: string[]; coverage: string[]; partnerType?: string; publicProfile: boolean }
export interface PayoutAccountInput { method: 'bank' | 'mobile_wallet'; holder: string; institution: string; country: string; accountNumber: string; routing?: string }

/** Stores where an organization is paid. It is used only after the desk has checked it. */
export async function saveAccount(tx: Tx, clock: Clock, me: Actor, org: { id: string; name: string }, a: PayoutAccountInput): Promise<void> {
  const row = await must(tx.row(`INSERT INTO core.payout_accounts (org_id, method, holder, institution, country, hint, details_encrypted, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [org.id, a.method, a.holder, a.institution, a.country, `…${a.accountNumber.slice(-4)}`, seal({ accountNumber: a.accountNumber, routing: a.routing ?? null }, org.id), me.userId]), 'Account')
  await openTask(tx, { key: `payout-account:${row.id}`, kind: 'verify_payout_account', title: `Check the payout account of ${org.name}`, dueAt: addDays(clock.now(), 2) })
  // Everyone who handles money hears about it, so a stolen login cannot redirect payouts quietly.
  await notify(tx, { orgId: me.orgId, action: 'money', title: `New payout account for ${org.name} submitted by ${me.userName}`, place: 'account', email: true })
  await recordEvent(tx, me, { type: 'payout_account.submitted', subject: ['organization', org.id], summary: 'Payout account submitted', details: { institution: a.institution } })
}

/** What partners manage about themselves. */
@Injectable()
export class AccountService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(FilesService) private files: FilesService) {}

  async terms(me: Actor): Promise<{ due: boolean; version: number }> {
    return this.db.system(async (tx) => {
      const version = await setting(tx, 'terms_version')
      return { version, due: !(await tx.row(`SELECT 1 FROM core.terms_acceptances WHERE org_id = $1 AND version >= $2`, [me.orgId, version])) }
    })
  }
  async acceptTerms(me: Actor): Promise<void> {
    await this.db.system(async (tx) => {
      const version = await setting(tx, 'terms_version')
      await tx.rows(`INSERT INTO core.terms_acceptances (org_id, version, user_id, accepted_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [me.orgId, version, me.userId, this.clock.now()])
      await recordEvent(tx, me, { type: 'terms.accepted', subject: ['organization', me.orgId], summary: `Terms accepted, version ${version}` })
    })
  }
  /** What the account still lacks. An item leaves the list once it is filled in. */
  async progress(me: Actor): Promise<{ missing: string[]; ownership: string | null; ownershipNote: string | null }> {
    return this.db.system(async (tx) => {
      const o = await must(tx.row(`SELECT o.*, u.phone, u.email_verified_at,
          EXISTS (SELECT 1 FROM core.files f WHERE f.org_id = o.id AND f.purpose = 'verification') AS has_document,
          EXISTS (SELECT 1 FROM core.payout_accounts a WHERE a.org_id = o.id AND a.status IN ('submitted', 'verified')) AS has_payout
        FROM core.organizations o, core.users u WHERE o.id = $1 AND u.id = $2`, [me.orgId, me.userId]), 'Account')
      const need: Array<[unknown, string]> = [[o.email_verified_at, 'Confirm your email address'], [o.phone, 'Your mobile number'], [o.about, 'About you'], [o.industries.length, 'Industries you know'],
        [o.coverage.length, 'Countries you cover'], [o.has_document, 'A document for the identity check'], [o.has_payout, 'Where we send your money']]
      if (o.account_type === 'organization') need.push([o.legal_name, 'Legal name'], [o.address, 'Business address'], [o.representative_name, 'Authorized representative'])
      return { missing: need.filter(([filled]) => !filled).map(([, label]) => label), ownership: o.ownership, ownershipNote: o.ownership_note }
    })
  }

  /** First steps for a new partner. Each is ticked from what has really been done. */
  async checklist(me: Actor): Promise<Array<{ label: string; place: string; done: boolean }>> {
    const { missing } = await this.progress(me)
    return this.db.system(async (tx) => {
      const x = await must(tx.row(`SELECT o.account_type,
          EXISTS (SELECT 1 FROM core.partnerships p WHERE p.partner_org_id = o.id AND p.status = 'approved') AS product,
          EXISTS (SELECT 1 FROM core.course_results r WHERE r.org_id = o.id AND r.user_id = $2 AND r.passed) AS trained,
          EXISTS (SELECT 1 FROM core.referral_links l WHERE l.partner_org_id = o.id) AS link,
          EXISTS (SELECT 1 FROM core.leads l WHERE l.partner_org_id = o.id) AS referral,
          (SELECT count(*) FROM core.memberships m WHERE m.org_id = o.id AND m.status = 'active') > 1 AS team,
          EXISTS (SELECT 1 FROM core.member_rules r WHERE r.org_id = o.id) AS shares
        FROM core.organizations o WHERE o.id = $1`, [me.orgId, me.userId]), 'Account')
      const can = (p: string) => (me.can ?? []).includes(p as never)
      const steps: Array<[boolean, string, string, unknown]> = [
        [can('account'), 'Finish your account details', 'account', !missing.length],
        [x.account_type === 'organization' && can('team'), 'Invite a colleague', 'team', x.team],
        [x.account_type === 'organization' && can('money'), 'Decide how members share commission', 'shares', x.shares],
        [can('catalogue'), 'Choose a product to sell', 'products', x.product],
        [can('leads'), 'Pass a course', 'training', x.trained],
        [can('leads'), 'Create a referral link', 'links', x.link],
        [can('leads'), 'Register your first customer', 'leads', x.referral],
      ]
      return steps.filter(([show]) => show).map(([, label, place, done]) => ({ label, place, done: !!done }))
    })
  }

  async updateProfile(me: Actor, p: ProfileInput): Promise<void> {
    await this.db.system(async (tx) => {
      await tx.rows(`UPDATE core.organizations SET website = $2, about = $3, industries = $4, segments = $5, coverage = $6, partner_type = CASE WHEN kind = 'partner' THEN $7 END, public_profile = $8 WHERE id = $1`,
        [me.orgId, p.website ?? null, p.about ?? '', p.industries, p.segments, p.coverage, p.partnerType ?? null, p.publicProfile])
      // Details a form does not show are left as they are.
      await tx.rows(`UPDATE core.organizations SET legal_name = coalesce($2, legal_name), business_type = coalesce($3, business_type), contact_email = coalesce($4, contact_email), contact_phone = coalesce($5, contact_phone),
        address = coalesce($6, address), representative_name = coalesce($7, representative_name), representative_role = coalesce($8, representative_role) WHERE id = $1`,
        [me.orgId, p.legalName ?? null, p.businessType ?? null, p.contactEmail ?? null, p.contactPhone ?? null, p.address ?? null, p.representativeName ?? null, p.representativeRole ?? null])
      await recordEvent(tx, me, { type: 'organization.profile_changed', subject: ['organization', me.orgId], summary: 'Profile updated' })
    })
  }

  async submitVerification(me: Actor, u: Upload & { expiresOn?: string }): Promise<{ id: string }> {
    return this.db.system(async (tx) => {
      if (u.label === 'Trade licence' && !u.expiresOn) throw new RuleError('Give the date the trade licence runs out')
      if (u.expiresOn && u.expiresOn < this.clock.now().toISOString().slice(0, 10)) throw new RuleError('This document has already expired. Send a current one.')
      const id = await this.files.store(tx, u, { orgId: me.orgId, userId: me.userId, purpose: 'verification' })
      await tx.rows(`UPDATE core.files SET expires_on = $2 WHERE id = $1`, [id, u.expiresOn ?? null])
      // The new one takes the place of earlier documents of the same kind. They are kept.
      await tx.rows(`UPDATE core.files SET replaced_at = $4 WHERE org_id = $1 AND purpose = 'verification' AND label = $2 AND id <> $3 AND replaced_at IS NULL`, [me.orgId, u.label, id, this.clock.now()])
      await tx.rows(`UPDATE core.organizations SET verification = 'submitted', verification_note = NULL WHERE id = $1 AND verification <> 'verified'`, [me.orgId])
      await tx.rows(`UPDATE core.document_requests SET done_at = $3 WHERE org_id = $1 AND label = $2 AND done_at IS NULL`, [me.orgId, u.label, this.clock.now()])
      await openTask(tx, { key: `verify:${me.orgId}:${id}`, kind: 'verify_organization', title: `Check the documents of ${me.orgName}`, dueAt: addDays(this.clock.now(), 2) })
      await recordEvent(tx, me, { type: 'organization.document_added', subject: ['organization', me.orgId], summary: 'Verification document added', details: { label: u.label } })
      return { id }
    })
  }

  // Webhooks ---------------------------------------------------------------------
  async addWebhook(me: Actor, url: string): Promise<{ secret: string }> {
    const secret = randomBytes(24).toString('base64url')
    await this.db.system(async (tx) => {
      if (!(await planOf(tx, me.orgId))?.api_access) throw new RuleError('Webhooks are not part of your plan')
      const { n } = await must(tx.row(`SELECT count(*)::int AS n FROM core.webhooks WHERE org_id = $1 AND active`, [me.orgId]), 'Webhooks')
      if (n >= 5) throw new RuleError('You can have up to 5 webhooks')
      await tx.rows(`INSERT INTO core.webhooks (org_id, url, secret) VALUES ($1, $2, $3)`, [me.orgId, url, secret])
      await recordEvent(tx, me, { type: 'webhook.added', subject: ['organization', me.orgId], summary: 'Webhook added', details: { url } })
    })
    return { secret }
  }
  async setWebhook(me: Actor, id: string, active: boolean): Promise<void> {
    await must(this.db.system((tx) => tx.row(`UPDATE core.webhooks SET active = $3 WHERE id = $1 AND org_id = $2 RETURNING id`, [id, me.orgId, active])), 'Webhook')
  }

  // Being paid ---------------------------------------------------------------------
  async addPayoutAccount(me: Actor, a: PayoutAccountInput): Promise<void> {
    await this.db.system((tx) => saveAccount(tx, this.clock, me, { id: me.orgId, name: me.orgName }, a))
  }
  async decidePayoutAccount(me: Actor, id: string, status: 'verified' | 'rejected'): Promise<void> {
    await this.db.system(async (tx) => {
      const a = await must(tx.row(`SELECT * FROM core.payout_accounts WHERE id = $1 FOR UPDATE`, [id]), 'Payout account')
      if (a.status !== 'submitted') throw new RuleError('This account has already been checked')
      if (status === 'verified' && a.created_by === me.userId && await setting(tx, 'second_person')) throw new RuleError('A second person has to check an account you entered')
      // A supplier has one account, which we manage for them: the newly checked one takes over.
      if (status === 'verified') await tx.rows(`UPDATE core.payout_accounts a SET status = 'replaced', is_default = false FROM core.organizations o WHERE o.id = a.org_id AND o.kind = 'supplier' AND a.org_id = $1 AND a.status = 'verified' AND a.id <> $2`, [a.org_id, id])
      await tx.rows(`UPDATE core.payout_accounts SET status = $2, decided_by = $3, is_default = $2 = 'verified' AND NOT EXISTS (SELECT 1 FROM core.payout_accounts d WHERE d.org_id = $4 AND d.is_default) WHERE id = $1`, [id, status, me.userId, a.org_id])
      await tx.rows(`UPDATE core.tasks SET status = 'done', done_by = $2, done_at = now() WHERE dedupe_key = $1`, [`payout-account:${id}`, me.userId])
      await notify(tx, { orgId: a.org_id, action: 'money', title: status === 'verified' ? 'Your payout account is confirmed' : 'Your payout account could not be confirmed. Please check the details and send them again.', place: 'account', email: true })
      await recordEvent(tx, me, { type: `payout_account.${status}`, subject: ['organization', a.org_id], summary: `Payout account ${status}` })
    })
  }
  /** Shows the full number to finance, and records who looked. */
  async revealPayoutAccount(me: Actor, id: string): Promise<{ accountNumber: string; routing: string | null }> {
    return this.db.system(async (tx) => {
      const a = await must(tx.row(`SELECT org_id, details_encrypted FROM core.payout_accounts WHERE id = $1`, [id]), 'Payout account')
      await recordEvent(tx, me, { type: 'payout_account.viewed', subject: ['organization', a.org_id], summary: 'Payout account details viewed' })
      return unseal(a.details_encrypted, a.org_id)
    })
  }
  async setSchedule(me: Actor, schedule: 'automatic' | 'on_request'): Promise<void> {
    await this.db.system((tx) => tx.rows(`UPDATE core.organizations SET payout_schedule = $2 WHERE id = $1`, [me.orgId, schedule]))
  }
  async setDefaultAccount(me: Actor, id: string): Promise<void> {
    await this.db.system(async (tx) => {
      const a = await must(tx.row(`SELECT status, institution FROM core.payout_accounts WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, me.orgId]), 'Payout account')
      if (a.status !== 'verified') throw new RuleError('Only a confirmed account can be the default')
      await tx.rows(`UPDATE core.payout_accounts SET is_default = false WHERE org_id = $1 AND is_default`, [me.orgId])
      await tx.rows(`UPDATE core.payout_accounts SET is_default = true WHERE id = $1`, [id])
      await notify(tx, { orgId: me.orgId, action: 'money', category: 'security', place: 'account', email: true, title: `${me.userName} changed the default payout account` })
      await recordEvent(tx, me, { type: 'payout_account.default', subject: ['organization', me.orgId], summary: 'Default payout account changed', details: { institution: a.institution } })
    })
  }
  async removeAccount(me: Actor, id: string): Promise<void> {
    await this.db.system(async (tx) => {
      const a = await must(tx.row(`SELECT is_default FROM core.payout_accounts WHERE id = $1 AND org_id = $2 AND status <> 'removed' FOR UPDATE`, [id, me.orgId]), 'Payout account')
      if (a.is_default && (await tx.row(`SELECT 1 FROM core.payout_accounts WHERE org_id = $1 AND status = 'verified' AND id <> $2`, [me.orgId, id]))) throw new RuleError('Choose another default account first')
      if (await tx.row(`SELECT 1 FROM core.payout_requests WHERE account_id = $1 AND status = 'open' UNION ALL SELECT 1 FROM core.payouts WHERE account_id = $1 AND status = 'processing'`, [id])) throw new RuleError('A payment to this account is on the way')
      await tx.rows(`UPDATE core.payout_accounts SET status = 'removed', is_default = false WHERE id = $1`, [id])
      await recordEvent(tx, me, { type: 'payout_account.removed', subject: ['organization', me.orgId], summary: 'Payout account removed' })
    })
  }
  /** Asks for everything that is ready, in one currency or in each, to the default account or a chosen one. */
  async requestPayout(me: Actor, input: { currency?: string; accountId?: string } = {}): Promise<void> {
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      if (await tx.row(`SELECT 1 WHERE core.under_review($1)`, [me.orgId])) throw new RuleError('Payouts are paused while we check some activity on your account')
      if (await tx.row(`SELECT 1 WHERE core.documents_lapsed($1, $2::date)`, [me.orgId, this.clock.now()])) throw new RuleError('One of your documents has expired. Send a new one under Account, then ask again.')
      const ready = await tx.rows(`SELECT currency, sum(amount_minor)::bigint AS total FROM core.payables WHERE org_id = $1 AND status = 'payable' AND ($2::text IS NULL OR currency = $2) GROUP BY currency HAVING sum(amount_minor) > 0`, [me.orgId, input.currency ?? null])
      if (ready.length === 0) throw new RuleError('There is nothing ready to be paid yet')
      const account = input.accountId
        ? await must(tx.row(`SELECT id FROM core.payout_accounts WHERE id = $1 AND org_id = $2 AND status = 'verified'`, [input.accountId, me.orgId]), 'Confirmed payout account')
        : await tx.row(`SELECT id FROM core.payout_accounts WHERE org_id = $1 AND is_default AND status = 'verified'`, [me.orgId])
      let asked = 0
      for (const x of ready) {
        const least = (await tx.row(`SELECT min_payout_minor AS v FROM core.currency_rules WHERE currency = $1`, [x.currency]))?.v
        if (least && x.total < least) {
          if (ready.length === 1) throw new RuleError(`The smallest withdrawal is ${formatMoney(least, x.currency)}`)
          continue
        }
        const r = await tx.row(`INSERT INTO core.payout_requests (org_id, created_by, currency, account_id, amount_minor) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`, [me.orgId, me.userId, x.currency, account?.id ?? null, x.total])
        if (!r) continue
        asked++
        await openTask(tx, { key: `payout-request:${r.id}`, kind: 'payout_request', title: `${me.orgName} asked to be paid ${formatMoney(x.total, x.currency)}`, dueAt: addDays(this.clock.now(), 3) })
        await notify(tx, { orgId: me.orgId, action: 'money', place: 'money', title: `Withdrawal of ${formatMoney(x.total, x.currency)} requested` })
      }
      if (!asked) throw new RuleError('You already have an open payout request')
    })
  }
  /** Only while nothing has been sent to the bank. The money never left the balance, so nothing has to move back. */
  async cancelWithdrawal(me: Actor, id: string): Promise<void> {
    await this.db.system(async (tx) => {
      const r = await must(tx.row(`SELECT status, payout_id FROM core.payout_requests WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, me.orgId]), 'Withdrawal')
      if (r.status !== 'open' || r.payout_id) throw new RuleError('This withdrawal is already being processed and cannot be cancelled')
      await tx.rows(`UPDATE core.payout_requests SET status = 'cancelled', cancelled_at = $2 WHERE id = $1`, [id, this.clock.now()])
      await closeTask(tx, `payout-request:${id}`)
      await recordEvent(tx, me, { type: 'payout_request.cancelled', subject: ['organization', me.orgId], summary: 'Withdrawal cancelled' })
    })
  }

  // To-dos ----------------------------------------------------------------------------
  async addTask(me: Actor, t: { title: string; notes?: string; priority: string; dueAt: string; assigneeId?: string; dealId?: string; prospectId?: string; leadId?: string }): Promise<void> {
    if (t.leadId) await must(this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => tx.row(`SELECT id FROM partner_api.leads WHERE id = $1`, [t.leadId])), 'Lead')
    if (t.dealId && me.kind !== 'platform') await must(this.db.run({ as: me.kind, orgId: me.orgId, userId: me.userId }, (tx) => tx.row(`SELECT id FROM ${me.kind}_api.deals WHERE id = $1`, [t.dealId])), 'Deal')
    await this.db.system(async (tx) => {
      if (t.assigneeId) await must(tx.row(`SELECT 1 FROM core.memberships WHERE org_id = $1 AND user_id = $2`, [me.orgId, t.assigneeId]), 'Team member')
      if (t.prospectId) await must(tx.row(`SELECT 1 FROM core.prospects WHERE id = $1 AND partner_org_id = $2`, [t.prospectId, me.orgId]), 'Customer')
      await tx.rows(`INSERT INTO core.tasks (dedupe_key, kind, title, notes, priority, due_at, org_id, assignee_id, created_by, opportunity_id, prospect_id, lead_id) VALUES ('manual:' || gen_random_uuid(), 'manual', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [t.title, t.notes ?? null, t.priority, t.dueAt, me.kind === 'platform' ? null : me.orgId, t.assigneeId ?? me.userId, me.userId, t.dealId ?? null, t.prospectId ?? null, t.leadId ?? null])
      if (t.assigneeId && t.assigneeId !== me.userId) await notify(tx, { orgId: me.orgId, userId: t.assigneeId, title: `${me.userName} gave you a task: ${t.title}`, opportunityId: t.dealId, place: 'tasks' })
    })
  }
  async finishTask(me: Actor, id: string, evidence?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const t = await must(tx.row(`SELECT kind, created_by FROM core.tasks WHERE id = $1 AND org_id IS NOT DISTINCT FROM $2 AND status = 'open' FOR UPDATE`, [id, me.kind === 'platform' ? null : me.orgId]), 'Task')
      // Tasks the platform set close themselves when the work is done.
      if (me.kind !== 'platform' && !t.created_by && t.kind !== 'follow_up') throw new RuleError('This task closes when the work itself is done')
      await tx.rows(`UPDATE core.tasks SET status = 'done', done_by = $2, done_at = now(), evidence = $3 WHERE id = $1`, [id, me.userId, evidence ?? null])
    })
  }

  /** A task marked done by mistake is put back. Only by the person who marked it, and only the same day. */
  async reopenTask(me: Actor, id: string): Promise<void> {
    await this.db.system(async (tx) => {
      await must(tx.row(`UPDATE core.tasks SET status = 'open', done_by = NULL, done_at = NULL, evidence = NULL
        WHERE id = $1 AND org_id IS NOT DISTINCT FROM $2 AND status = 'done' AND done_by = $3 AND done_at > now() - interval '1 day' RETURNING id`, [id, me.kind === 'platform' ? null : me.orgId, me.userId]), 'Task')
    })
  }

  async addComment(me: Actor, dealId: string, body: string): Promise<void> {
    if (me.kind !== 'platform') await must(this.db.run({ as: me.kind, orgId: me.orgId, userId: me.userId }, (tx) => tx.row(`SELECT id FROM ${me.kind}_api.deals WHERE id = $1`, [dealId])), 'Deal')
    await this.db.system(async (tx) => {
      await tx.rows(`INSERT INTO core.comments (opportunity_id, org_id, user_id, body) VALUES ($1, $2, $3, $4)`, [dealId, me.orgId, me.userId, body])
      // "@Mei Tan" tells that colleague. Only people in the same account can be named.
      const team = await tx.rows(`SELECT u.id, u.name FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = $1 AND u.id <> $2`, [me.orgId, me.userId])
      const text = body.toLowerCase()
      for (const u of team) if (text.split(`@${u.name.toLowerCase()}`).slice(1).some((after) => !/^[\p{L}\d]/u.test(after))) await notify(tx, { orgId: me.orgId, userId: u.id, title: `${me.userName} mentioned you in a note`, opportunityId: dealId, email: true })
    })
  }
}
