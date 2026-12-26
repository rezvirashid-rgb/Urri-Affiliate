import { googlePerson, googleReady } from './google.ts'
import { international, sendSms, smsReady } from './sms.ts'
import { ACTIONS, type Action, addDays, parseTable } from '@app/domain'
import { count, counted, forget } from '../shared/limits.ts'
import { seal, unseal } from '../shared/secrets.ts'
import { matchStep, newSecret } from './totp.ts'
import { createHash, randomBytes, scrypt, timingSafeEqual, randomInt } from 'node:crypto'
import { promisify } from 'node:util'
import { HttpException, Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import type { Row, Tx } from '@app/db'
import { effective, ORG_ROLES } from '@app/domain'
import { type Actor, appUrl, Clock, Db, must, NotFound, type OrgKind, HOUSE, queueEmail, recordEvent, requireActive, RuleError, notify, openTask, setting, toJson } from '../shared/core.ts'

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>
const SESSION_DAYS = 14
const MAX_ATTEMPTS = 10
const MAX_FROM_ONE_ADDRESS = 50
const WINDOW_MINUTES = 15
/** Columns that say whether the rule is on and whether this person has set two-step sign-in up. */
const NEEDS_TWO_STEP = `u.totp_on, coalesce((SELECT value FROM core.settings WHERE key = 'require_two_step'), 0) = 1 AS two_step_rule`
/** The platform's own team, and anyone who handles money. */
const needsTwoStep = (r: Row, can: readonly string[]) => r.two_step_rule && !r.totp_on && (r.kind === 'platform' || can.includes('money') || can.includes('pay'))

export const hashToken = (token: string): Buffer => createHash('sha256').update(token).digest()
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('base64')}.${(await derive(password, salt, 64)).toString('base64')}`
}
async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split('.').map((s) => Buffer.from(s, 'base64'))
  return timingSafeEqual(await derive(password, salt!, 64), hash!)
}
const LINK_DAYS = { invite: 14, reset: 1 / 24, verify: 7 }
type LinkKind = keyof typeof LINK_DAYS
export interface Registration { kind: 'partner' | 'customer'; code?: string; orgName: string; country: string; website?: string; industries?: string[]; about?: string; partnerType?: string; name: string; email: string; password: string; accountType?: 'individual' | 'organization'; mobile?: string; legalName?: string; businessType?: string; contactEmail?: string; contactPhone?: string; address?: string; representativeName?: string; representativeRole?: string; acceptTerms?: boolean }
const DUMMY = hashPassword(randomBytes(8).toString('hex'))

@Injectable()
export class IdentityService {
  /** Failed sign-ins per email. Kept in memory, so it resets on restart and is per server. */
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  async register(input: Registration): Promise<{ token: string }> {
    const password = await hashPassword(input.password)
    return this.db.system((tx) => this.createOrg(tx, input, password))
  }

  private async createOrg(tx: Tx, input: Omit<Registration, 'password'>, password: string, lead?: { orgId: string; overrideBps: number }): Promise<{ token: string }> {
    if (await tx.row(`SELECT 1 FROM core.users WHERE email = $1`, [input.email])) throw new RuleError('An account with this email already exists')
    // The partner whose link brought this customer keeps them.
    const link = input.kind === 'customer' && input.code ? await tx.row(`SELECT id, partner_org_id FROM core.referral_links WHERE code = $1 AND active`, [input.code]) : undefined
    const org = await must(tx.row(
      `INSERT INTO core.organizations (kind, name, country, website, industries, about, partner_type, lead_partner_id, override_bps, status, referral_link_id, referred_partner_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [input.kind, input.orgName, input.country, input.website ?? null, input.industries ?? [], input.about ?? '', input.partnerType ?? null, lead?.orgId ?? null, lead?.overrideBps ?? 0, input.kind === 'customer' ? 'active' : 'pending', link?.id ?? null, link?.partner_org_id ?? null]), 'Organization')
    const user = await must(tx.row(`INSERT INTO core.users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id`, [input.email, input.name, password]), 'User')
    if (input.kind === 'partner') {
      const person = input.accountType === 'individual'
      await tx.rows(`UPDATE core.organizations SET account_type = $2, legal_name = $3, business_type = $4, contact_email = $5, contact_phone = $6, address = $7, representative_name = $8, representative_role = $9, terms_accepted_at = CASE WHEN $10 THEN now() END, partner_type = coalesce(partner_type, $11) WHERE id = $1`,
        [org.id, input.accountType ?? 'organization', input.legalName ?? null, input.businessType ?? null, input.contactEmail ?? null, input.contactPhone ?? null, input.address ?? null, input.representativeName ?? null, input.representativeRole ?? null, !!input.acceptTerms, person ? 'individual' : null])
    }
    if (input.kind === 'partner') {
      if (input.accountType !== 'individual') await tx.rows(`UPDATE core.organizations SET ownership = 'pending' WHERE id = $1`, [org.id])
      if (input.acceptTerms) await tx.rows(`INSERT INTO core.terms_acceptances (org_id, version, user_id, accepted_at) VALUES ($1, $2, $3, $4)`, [org.id, await setting(tx, 'terms_version'), user.id, this.clock.now()])
    }
    if (input.mobile) await tx.rows(`UPDATE core.users SET phone = $2 WHERE id = $1`, [user.id, input.mobile])
    const role = input.kind === 'partner' ? 'owner' : 'admin'
    await tx.rows(`INSERT INTO core.memberships (user_id, org_id, role) VALUES ($1, $2, $3)`, [user.id, org.id, role])
    await recordEvent(tx, { userId: user.id, userName: input.name, orgId: org.id, orgName: input.orgName, kind: input.kind, role },
      { type: 'organization.registered', subject: ['organization', org.id], summary: `New ${input.kind} registered`, details: { name: input.orgName, leadPartner: lead?.orgId } })
    await this.sendLink(tx, 'verify', { email: input.email, userId: user.id, orgId: org.id }, { name: input.name })
    return { token: await this.startSession(tx, user.id, org.id) }
  }

  /** The people who can change what someone may do. */
  async admins(orgId: string): Promise<string[]> {
    return (await this.db.system((tx) => tx.rows(`SELECT u.name FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = $1 AND m.status = 'active' AND m.role IN ('owner', 'admin') ORDER BY m.role DESC, u.name LIMIT 3`, [orgId]))).map((r) => r.name)
  }

  // Sign-up finished later ------------------------------------------------------
  /** Keeps what was typed for 7 days and emails a link to carry on anywhere. Never a password or a tick. */
  async saveDraft(email: string, data: Record<string, string>): Promise<void> {
    const token = randomBytes(32).toString('base64url')
    await this.db.system(async (tx) => {
      await tx.rows(`DELETE FROM core.registration_drafts WHERE email = $1 OR expires_at < $2`, [email, this.clock.now()])
      const kept = Object.fromEntries(Object.entries(data).filter(([k]) => !/password|accept|code/i.test(k)))
      await tx.rows(`INSERT INTO core.registration_drafts (token_hash, email, data, expires_at) VALUES ($1, $2, $3, $4)`, [hashToken(token), email, toJson(kept), addDays(this.clock.now(), 7)])
      await queueEmail(tx, { to: email, template: 'resume', values: { link: appUrl(`/register/partner?resume=${token}`) } })
    })
  }
  async readDraft(token: string): Promise<unknown> {
    return (await must(this.db.system((tx) => tx.row(`SELECT data FROM core.registration_drafts WHERE token_hash = $1 AND expires_at > $2`, [hashToken(token), this.clock.now()])), 'Saved sign-up')).data
  }

  // Links sent by email -----------------------------------------------------------
  private async sendLink(tx: Tx, kind: LinkKind, l: { days?: number; email?: string; phone?: string; userId?: string; orgId?: string; role?: string; overrideBps?: number; createdBy?: string }, values: Record<string, string>): Promise<string> {
    const token = randomBytes(32).toString('base64url')
    await tx.rows(`INSERT INTO core.access_links (token_hash, kind, user_id, org_id, email, role, override_bps, created_by, expires_at, phone) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(secs => $9), $10)`,
      [hashToken(token), kind, l.userId ?? null, l.orgId ?? null, l.email, l.role ?? null, l.overrideBps ?? null, l.createdBy ?? null, (l.days ?? LINK_DAYS[kind]) * 86_400, l.phone ?? null])
    const link = appUrl(`/${{ invite: 'join', reset: 'reset', verify: 'verify' }[kind]}/${token}`)
    if (l.email) await queueEmail(tx, { to: l.email, orgId: l.orgId, template: kind, values: { ...values, link } })
    return link
  }
  private async useLink(tx: Tx, kind: LinkKind, token: string) {
    const link = await tx.row(`UPDATE core.access_links SET used_at = now() WHERE token_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now() RETURNING *`, [hashToken(token), kind])
    if (!link) throw new RuleError('This link has expired or was already used. Ask for a new one.')
    return link
  }

  /** Answers the same whether or not the address has an account. */
  async forgotPassword(email: string): Promise<void> {
    await this.db.system(async (tx) => {
      const user = await tx.row(`SELECT id, name FROM core.users WHERE email = $1`, [email])
      if (user) await this.sendLink(tx, 'reset', { email, userId: user.id }, { name: user.name })
    })
  }
  async resetPassword(token: string, password: string): Promise<void> {
    const hash = await hashPassword(password)
    await this.db.system(async (tx) => {
      const link = await this.useLink(tx, 'reset', token)
      await tx.rows(`UPDATE core.users SET password_hash = $2, email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1`, [link.user_id, hash])
      await tx.rows(`DELETE FROM core.sessions WHERE user_id = $1`, [link.user_id])
    })
  }
  async verifyEmail(token: string, session?: string): Promise<void> {
    const me = session ? await this.actorFor(session) : undefined
    await this.db.system(async (tx) => {
      const link = await this.useLink(tx, 'verify', token)
      // A confirmed customer address opens past orders. Someone else may have typed this address, so the owner of the mailbox must also know the password.
      if (me?.userId !== link.user_id && (await tx.row(`SELECT 1 FROM core.memberships m JOIN core.organizations o ON o.id = m.org_id WHERE m.user_id = $1 AND o.kind = 'customer'`, [link.user_id]))) throw new RuleError('Sign in first, then open the link in the email again')
      await tx.rows(`UPDATE core.users SET email_verified_at = now() WHERE id = $1`, [link.user_id])
      // Someone who asked through a partner's link on one device and registered on another stays with that partner.
      // Only the confirmed email joins the two, so nobody can claim another person's referral.
      await tx.rows(`UPDATE core.organizations o SET referral_link_id = found.link_id, referred_partner_id = found.partner_org_id
        FROM core.memberships m, core.users u,
          LATERAL (SELECT e.link_id, l.partner_org_id FROM core.enquiries e JOIN core.referral_links l ON l.id = e.link_id WHERE lower(e.contact_email) = lower(u.email) AND e.created_at > $2::timestamptz - interval '90 days' ORDER BY e.created_at DESC LIMIT 1) found
        WHERE u.id = $1 AND m.user_id = u.id AND o.id = m.org_id AND o.kind = 'customer' AND o.referred_partner_id IS NULL`, [link.user_id, this.clock.now()])
    })
  }
  async resendVerification(me: Actor<OrgKind>): Promise<void> {
    await this.db.system(async (tx) => {
      const u = await must(tx.row(`SELECT email, name, email_verified_at FROM core.users WHERE id = $1`, [me.userId]), 'User')
      if (u.email_verified_at) throw new RuleError('Your email is already confirmed')
      await this.sendLink(tx, 'verify', { email: u.email, userId: me.userId, orgId: me.orgId }, { name: u.name })
    })
  }

  async changePassword(me: Actor<OrgKind>, current: string, next: string, sessionToken: string): Promise<void> {
    const user = await must(this.db.system((tx) => tx.row(`SELECT password_hash FROM core.users WHERE id = $1`, [me.userId])), 'User')
    if (!(await passwordMatches(current, user.password_hash))) throw new RuleError('Your current password is incorrect')
    const hash = await hashPassword(next)
    await this.db.system(async (tx) => {
      await tx.rows(`UPDATE core.users SET password_hash = $2 WHERE id = $1`, [me.userId, hash])
      await tx.rows(`DELETE FROM core.sessions WHERE user_id = $1 AND token_hash <> $2`, [me.userId, hashToken(sessionToken)])
    })
  }

  /** Asks for the password again before a step that no second person can check. */
  async confirmPassword(userId: string, password: string): Promise<void> {
    const user = await must(this.db.system((tx) => tx.row(`SELECT password_hash FROM core.users WHERE id = $1`, [userId])), 'User')
    if (!(await passwordMatches(password, user.password_hash))) throw new RuleError('Your password is incorrect')
  }

  // Team ----------------------------------------------------------------------------
  /** Invites a colleague, or with `overrideBps` a new partner who will work under this one. */
  async invite(me: Actor<OrgKind>, input: { email?: string; mobile?: string; role: string; overrideBps?: number; validDays?: number }): Promise<{ link: string }> {
    const phone = input.email ? undefined : international(input.mobile ?? '')
    if (!input.email && !phone) throw new RuleError('Enter an email address, or a mobile number with its country code, for example +880 1712 345678')
    if (phone && (me.kind !== 'partner' || input.overrideBps !== undefined)) throw new RuleError('Invite by email address here')
    const sent = await this.db.system((tx) => this.inviteOne(tx, me, { ...input, phone }))
    // The link is also shown to the person inviting, so a text message that does not go out loses nothing.
    if (phone && smsReady()) await sendSms(phone, `${me.userName} invited you to join ${me.orgName}: ${sent.link}`).catch(() => {})
    return sent
  }
  /** Checks a list of invitations row by row. Nothing is sent unless every row is right and sending was asked for. */
  async inviteList(me: Actor<OrgKind>, sheet: string, send: boolean): Promise<{ rows: Array<{ line: number; email: string; role: string; errors: string[] }>; sent: number }> {
    const table = parseTable(sheet).map((cells, i) => ({ line: i + 1, cells })).filter((r) => r.cells.some(Boolean))
    if (table[0]?.cells[0]?.toLowerCase() === 'email') table.shift()
    if (!table.length) throw new RuleError('The list is empty')
    if (table.length > 200) throw new RuleError('Invite up to 200 people at a time')
    const roles = Object.entries(ORG_ROLES[me.kind]).filter(([key]) => key !== 'owner')
    return this.db.system(async (tx) => {
      const seen = new Set<string>(), rows = []
      for (const { line, cells } of table) {
        const email = (cells[0] ?? '').toLowerCase(), given = (cells[1] ?? '').toLowerCase()
        const role = given ? roles.find(([key, r]) => key === given || r.label.toLowerCase() === given)?.[0] : 'member'
        const errors: string[] = []
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('This is not an email address')
        else if (seen.has(email)) errors.push('This address is already in the list above')
        else if (await tx.row(`SELECT 1 FROM core.users u JOIN core.memberships m ON m.user_id = u.id JOIN core.organizations o ON o.id = m.org_id WHERE u.email = $1 AND (o.kind <> 'partner' OR o.account_type = 'organization')`, [email])) errors.push('This person already belongs to an organization')
        if (!role) errors.push(`Unknown role "${cells[1]}"`)
        seen.add(email)
        rows.push({ line, email, role: role ?? '', errors })
      }
      if (!send || rows.some((r) => r.errors.length)) return { rows, sent: 0 }
      for (const r of rows) await this.inviteOne(tx, me, { email: r.email, role: r.role })
      return { rows, sent: rows.length }
    })
  }
  private async inviteOne(tx: Tx, me: Actor<OrgKind>, input: { email?: string; phone?: string; role: string; overrideBps?: number; validDays?: number }): Promise<{ link: string }> {
      await requireActive(tx, me)
      const own = await tx.row(`SELECT account_type FROM core.organizations WHERE id = $1`, [me.orgId])
      if (me.kind === 'partner' && own?.account_type === 'individual' && input.overrideBps === undefined) throw new RuleError('A personal account has no team. Register your organization to invite people.')
      // Someone with only a personal account may also join one organization.
      const theirs = !input.email ? [] : await tx.rows(`SELECT o.kind, o.account_type FROM core.users u JOIN core.memberships m ON m.user_id = u.id JOIN core.organizations o ON o.id = m.org_id WHERE u.email = $1`, [input.email])
      if (theirs.length && !(me.kind === 'partner' && input.overrideBps === undefined && theirs.every((t) => t.kind === 'partner' && t.account_type === 'individual'))) throw new RuleError('This person already has an account')
      if (me.kind === 'customer' && !(await tx.row(`SELECT 1 FROM core.users WHERE id = $1 AND email_verified_at IS NOT NULL`, [me.userId]))) throw new RuleError('Confirm your own email address first')
      const sub = input.overrideBps !== undefined
      if (sub) {
        const org = await must(tx.row(`SELECT kind, lead_partner_id FROM core.organizations WHERE id = $1`, [me.orgId]), 'Organization')
        if (org.kind !== 'partner' || org.lead_partner_id) throw new RuleError('Only a partner who joined directly can bring in other partners')
      } else {
        if (!ORG_ROLES[me.kind][input.role] || input.role === 'owner') throw new RuleError('Unknown role')
        this.within(me, effective(me.kind, input.role))
        const plan = await planOf(tx, me.orgId)
        const { n } = await must(tx.row(`SELECT (SELECT count(*) FROM core.memberships WHERE org_id = $1)::int + (SELECT count(*) FROM core.access_links WHERE org_id = $1 AND kind = 'invite' AND override_bps IS NULL AND used_at IS NULL AND expires_at > now())::int AS n`, [me.orgId]), 'Team')
        if (plan?.max_team && n >= plan.max_team) throw new RuleError(`Your ${plan.name} plan allows ${plan.max_team} people. Ask the platform to change your plan.`)
      }
      await tx.rows(`UPDATE core.access_links SET expires_at = now() WHERE org_id = $1 AND (email = $2 OR phone = $3) AND kind = 'invite' AND used_at IS NULL`, [me.orgId, input.email ?? null, input.phone ?? null])
      const link = await this.sendLink(tx, 'invite', { days: input.validDays, email: input.email, phone: input.phone, orgId: me.orgId, role: sub ? 'admin' : input.role, overrideBps: input.overrideBps, createdBy: me.userId }, { inviter: me.userName, organization: me.orgName })
      await recordEvent(tx, me, { type: 'team.invited', subject: ['organization', me.orgId], summary: sub ? 'Partner invited' : 'Team member invited', details: { email: input.email ?? input.phone, role: input.role, overrideBps: input.overrideBps } })
      return { link }
  }
  async cancelInvite(me: Actor<OrgKind>, id: string): Promise<void> {
    await must(this.db.system((tx) => tx.row(`UPDATE core.access_links SET used_at = now() WHERE id = $1 AND org_id = $2 AND kind = 'invite' AND used_at IS NULL RETURNING id`, [id, me.orgId])), 'Invitation')
  }
  /** What someone sees before accepting an invitation. */
  async readInvite(token: string) {
    return must(this.db.system((tx) => tx.row(`SELECT l.email, l.phone, l.role, l.override_bps IS NOT NULL AS new_partner, o.name AS organization, o.kind,
        EXISTS (SELECT 1 FROM core.users u JOIN core.memberships m ON m.user_id = u.id WHERE u.email = l.email) AS existing,
        o.kind = 'partner' AND o.account_type = 'organization' AND l.override_bps IS NULL AS shares,
        coalesce((SELECT keep_pending FROM core.exit_rules e WHERE e.org_id = o.id ORDER BY set_at DESC, e.id LIMIT 1), true) AS keep_pending
      FROM core.access_links l JOIN core.organizations o ON o.id = l.org_id WHERE l.token_hash = $1 AND l.kind = 'invite' AND l.used_at IS NULL AND l.expires_at > now()`, [hashToken(token)])), 'Invitation')
  }
  async declineInvite(token: string): Promise<void> {
    await this.db.system(async (tx) => {
      const link = await this.useLink(tx, 'invite', token)
      await tx.rows(`UPDATE core.access_links SET declined_at = now() WHERE id = $1`, [link.id])
      await notify(tx, { orgId: link.org_id, action: 'team', title: `${link.email ?? link.phone} declined your invitation`, place: 'team' })
    })
  }
  async acceptInvite(token: string, input: { name?: string; email?: string; password: string; orgName?: string; country?: string }): Promise<{ token: string }> {
    const password = await hashPassword(input.password)
    return this.db.system(async (tx) => {
      const link = await this.useLink(tx, 'invite', token)
      // Invited by mobile number, they say which address is theirs, and confirm it afterwards.
      const byPhone = !link.email
      if (byPhone && !input.email) throw new RuleError('Enter your email address')
      link.email ??= input.email
      // Someone who already has a personal account proves it is theirs, and keeps their password.
      const known = await tx.row(`SELECT u.id, u.name, u.password_hash FROM core.users u WHERE u.email = $1 AND EXISTS (SELECT 1 FROM core.memberships m WHERE m.user_id = u.id)`, [link.email])
      if (known) {
        if (link.override_bps !== null || !(await passwordMatches(input.password, known.password_hash))) throw new RuleError('Enter the password of your existing account')
        if (await tx.row(`SELECT 1 FROM core.memberships m JOIN core.organizations o ON o.id = m.org_id WHERE m.user_id = $1 AND (o.kind <> 'partner' OR o.account_type = 'organization')`, [known.id])) throw new RuleError('You already belong to an organization. Leave it first.')
        await tx.rows(`INSERT INTO core.memberships (user_id, org_id, role) VALUES ($1, $2, $3)`, [known.id, link.org_id, link.role])
        const org = await must(tx.row(`SELECT name, kind FROM core.organizations WHERE id = $1`, [link.org_id]), 'Organization')
        await recordEvent(tx, { userId: known.id, userName: known.name, orgId: link.org_id, orgName: org.name, kind: org.kind, role: link.role }, { type: 'team.joined', subject: ['organization', link.org_id], summary: 'Team member joined' })
        return { token: await this.startSession(tx, known.id, link.org_id) }
      }
      if (!input.name) throw new RuleError('Enter your name')
      if (byPhone && await tx.row(`SELECT 1 FROM core.users WHERE email = $1`, [link.email])) throw new RuleError('That address already has a record here. Ask to be invited by email.')
      if (link.override_bps !== null) {
        if (!input.orgName || !input.country) throw new RuleError('Enter your business name and country')
        return this.createOrg(tx, { kind: 'partner', orgName: input.orgName, country: input.country, name: input.name, email: link.email }, password, { orgId: link.org_id, overrideBps: link.override_bps })
      }
      // Someone removed from an earlier team keeps their address and may join again.
      const user = await must(tx.row(`INSERT INTO core.users (email, name, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO UPDATE SET name = $2, password_hash = $3, email_verified_at = NULL WHERE NOT EXISTS (SELECT 1 FROM core.memberships m WHERE m.user_id = core.users.id) RETURNING id`, [link.email, input.name, password]), 'Invitation')
      await tx.rows(`INSERT INTO core.memberships (user_id, org_id, role) VALUES ($1, $2, $3)`, [user.id, link.org_id, link.role])
      const org = await must(tx.row(`SELECT name, kind FROM core.organizations WHERE id = $1`, [link.org_id]), 'Organization')
      await recordEvent(tx, { userId: user.id, userName: input.name, orgId: link.org_id, orgName: org.name, kind: org.kind, role: link.role }, { type: 'team.joined', subject: ['organization', link.org_id], summary: 'Team member joined', details: { role: link.role } })
      if (org.kind === 'customer' || byPhone) await this.sendLink(tx, 'verify', { email: link.email, userId: user.id, orgId: link.org_id }, { name: input.name })
      return { token: await this.startSession(tx, user.id, link.org_id) }
    })
  }
  async setRole(me: Actor<OrgKind>, userId: string, role: string | null): Promise<void> {
    if (role && !ORG_ROLES[me.kind][role]) throw new RuleError('Unknown role')
    await this.db.system(async (tx) => {
      const person = await this.manageable(tx, me, userId)
      if (role === 'owner' && me.role !== 'owner') throw new RuleError('Only an owner can make someone an owner')
      if (role !== person.role) await this.keepsOneInCharge(tx, me, person)
      if (role && role !== person.role) await notify(tx, { orgId: me.orgId, userId, category: 'team', title: `Your role is now ${ORG_ROLES[me.kind][role]!.label}`, email: true })
      if (role) {
        this.within(me, effective(me.kind, role))
        // Choosing a built-in role replaces a custom one. An owner is never restricted, so exceptions are dropped.
        await tx.rows(`UPDATE core.memberships SET role = $3, custom_role_id = NULL${role === 'owner' ? `, granted = '{}', removed = '{}'` : ''} WHERE org_id = $1 AND user_id = $2`, [me.orgId, userId, role])
        await tx.rows(`UPDATE core.api_keys SET role = $3 WHERE org_id = $1 AND user_id = $2`, [me.orgId, userId, role])
      } else {
        await this.detach(tx, me.orgId, userId)
      }
      await recordEvent(tx, me, { type: role ? 'team.role_changed' : 'team.removed', subject: ['user', userId], summary: role ? 'Team role changed' : 'Team member removed', details: { before: person.label, after: role ? ORG_ROLES[me.kind][role]!.label : 'Removed' } })
    })
  }

  private async detach(tx: Tx, orgId: string, userId: string): Promise<void> {
    await tx.rows(`DELETE FROM core.sessions WHERE user_id = $1 AND org_id = $2`, [userId, orgId])
    await tx.rows(`UPDATE core.api_keys SET revoked_at = now() WHERE org_id = $1 AND user_id = $2 AND revoked_at IS NULL`, [orgId, userId])
    await tx.rows(`UPDATE core.teams SET leader_id = NULL WHERE org_id = $1 AND leader_id = $2`, [orgId, userId])
    await tx.rows(`DELETE FROM core.memberships WHERE org_id = $1 AND user_id = $2`, [orgId, userId])
  }
  /** A person leaves their organization by their own choice. What was recorded for them stays owed. */
  async leave(me: Actor<OrgKind>, password: string): Promise<void> {
    await this.confirmPassword(me.userId, password)
    await this.db.system(async (tx) => {
      const org = await must(tx.row(`SELECT account_type FROM core.organizations WHERE id = $1`, [me.orgId]), 'Organization')
      if (org.account_type === 'individual') throw new RuleError('This is your own account. To close it, use Account settings.')
      const team = await tx.rows(`SELECT user_id, role, status FROM core.memberships WHERE org_id = $1 FOR UPDATE`, [me.orgId])
      await this.keepsOneInCharge(tx, me, { role: me.role, team })
      await this.detach(tx, me.orgId, me.userId)
      await notify(tx, { orgId: me.orgId, action: 'team', category: 'team', place: 'team', title: `${me.userName} left your organization`, email: true })
      await recordEvent(tx, me, { type: 'team.left', subject: ['user', me.userId], summary: 'Team member left' })
    })
  }

  /** The colleague being changed. Only an owner may change an owner. */
  private async manageable(tx: Tx, me: Actor<OrgKind>, userId: string) {
    const team = await tx.rows(`SELECT user_id, role, status, granted, removed, custom_role_id, team_id, (SELECT actions FROM core.custom_roles c WHERE c.id = m.custom_role_id) AS custom,
      (SELECT name FROM core.custom_roles c WHERE c.id = m.custom_role_id) AS custom_name, (SELECT name FROM core.teams t WHERE t.id = m.team_id) AS team_name FROM core.memberships m WHERE org_id = $1 FOR UPDATE`, [me.orgId])
    const person = team.find((m) => m.user_id === userId)
    if (!person) throw new NotFound('Team member')
    if (person.role === 'owner' && me.role !== 'owner') throw new RuleError('Only an owner can change an owner')
    this.within(me, effective(me.kind, person.role, person))
    return { role: person.role as string, team, granted: person.granted as string[], removed: person.removed as string[], teamName: person.team_name as string | null, label: (person.custom_name ?? ORG_ROLES[me.kind][person.role]?.label ?? person.role) as string }
  }
  /** Nobody who is not an owner or admin can hand out, or change someone with, more than they may do themselves. */
  private within(me: Actor<OrgKind>, actions: readonly Action[]): void {
    if (me.role !== 'owner' && me.role !== 'admin' && actions.some((a) => !(me.can ?? []).includes(a))) throw new RuleError('This goes beyond what your own role allows. Ask an owner.')
  }
  /** A partner always has an owner, and a company always has an admin. */
  private async keepsOneInCharge(tx: Tx, me: Actor<OrgKind>, person: { role: string; team: Array<Record<string, any>> }) {
    const top = me.kind === 'customer' || me.kind === 'platform' ? 'admin' : 'owner'
    if (person.role === top && person.team.filter((m) => m.role === top && m.status === 'active').length === 1) throw new RuleError(`Your team needs at least one ${top}`)
  }
  /** Stops someone signing in without removing what they did, or lets them back. */
  async setMemberStatus(me: Actor<OrgKind>, userId: string, status: 'active' | 'suspended'): Promise<void> {
    await this.db.system(async (tx) => {
      const person = await this.manageable(tx, me, userId)
      if (userId === me.userId) throw new RuleError('You cannot suspend yourself')
      if (status === 'suspended') await this.keepsOneInCharge(tx, me, person)
      await tx.rows(`UPDATE core.memberships SET status = $3 WHERE org_id = $1 AND user_id = $2`, [me.orgId, userId, status])
      if (status === 'suspended') await tx.rows(`DELETE FROM core.sessions WHERE user_id = $1 AND org_id = $2`, [userId, me.orgId])
      await recordEvent(tx, me, { type: status === 'suspended' ? 'team.suspended' : 'team.restored', subject: ['user', userId], summary: status === 'suspended' ? 'Team member suspended' : 'Team member restored' })
    })
  }
  /** Puts someone in a team, or takes them out of it. */
  async setTeam(me: Actor<OrgKind>, userId: string, teamId: string | null): Promise<void> {
    await this.db.system(async (tx) => {
      const person = await this.manageable(tx, me, userId)
      const unit = teamId ? await must(tx.row(`SELECT name FROM core.teams WHERE id = $1 AND org_id = $2`, [teamId, me.orgId]), 'Team') : undefined
      await tx.rows(`UPDATE core.memberships SET team_id = $3 WHERE org_id = $1 AND user_id = $2`, [me.orgId, userId, teamId])
      await notify(tx, { orgId: me.orgId, userId, category: 'team', title: teamId ? 'You were added to a team' : 'You were taken out of your team' })
      await recordEvent(tx, me, { type: 'team.moved', subject: ['user', userId], summary: 'Team member moved', details: { before: person.teamName ?? 'No team', after: unit?.name ?? 'No team' } })
    })
  }
  /** Creates or renames a team. Its leader joins it. */
  async saveTeam(me: Actor<OrgKind>, input: { id?: string; name: string; leaderId?: string; parentId?: string; kind: string }): Promise<void> {
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      if (input.leaderId) await must(tx.row(`SELECT 1 FROM core.memberships WHERE org_id = $1 AND user_id = $2`, [me.orgId, input.leaderId]), 'Team member')
      if (await tx.row(`SELECT 1 FROM core.teams WHERE org_id = $1 AND lower(name) = lower($2) AND id IS DISTINCT FROM $3`, [me.orgId, input.name, input.id ?? null])) throw new RuleError('You already have a team with this name')
      if (input.parentId) {
        await must(tx.row(`SELECT 1 FROM core.teams WHERE id = $1 AND org_id = $2`, [input.parentId, me.orgId]), 'Unit above')
        if (input.id && (await tx.row(`SELECT 1 FROM core.unit_tree($1) AS t(id) WHERE t.id = $2`, [input.id, input.parentId]))) throw new RuleError('A unit cannot sit inside itself or inside one of its own units')
      }
      const v = [me.orgId, input.name, input.leaderId ?? null, input.parentId ?? null, input.kind]
      const team = input.id
        ? await must(tx.row(`UPDATE core.teams SET name = $2, leader_id = $3, parent_id = $4, kind = $5 WHERE org_id = $1 AND id = $6 RETURNING id`, [...v, input.id]), 'Team')
        : await must(tx.row(`INSERT INTO core.teams (org_id, name, leader_id, parent_id, kind) VALUES ($1, $2, $3, $4, $5) RETURNING id`, v), 'Team')
      if (input.leaderId) await tx.rows(`UPDATE core.memberships SET team_id = $3, role = CASE WHEN role = 'member' THEN 'leader' ELSE role END WHERE org_id = $1 AND user_id = $2`, [me.orgId, input.leaderId, team.id])
      await recordEvent(tx, me, { type: 'team.saved', subject: ['organization', me.orgId], summary: input.id ? 'Team changed' : 'Team created', details: { name: input.name } })
    })
  }
  async removeTeam(me: Actor<OrgKind>, id: string): Promise<void> {
    await this.db.system(async (tx) => {
      await must(tx.row(`DELETE FROM core.teams WHERE id = $1 AND org_id = $2 RETURNING id`, [id, me.orgId]), 'Team')
      await recordEvent(tx, me, { type: 'team.deleted', subject: ['organization', me.orgId], summary: 'Team removed' })
    })
  }
  private picked(actions: string[]): Action[] {
    return ACTIONS.filter((a) => actions.includes(a))
  }
  /** A role made by the owner from the list of permissions. */
  async saveRole(me: Actor<OrgKind>, input: { id?: string; name: string; actions: string[] }): Promise<void> {
    const actions = this.picked(input.actions)
    if (!actions.length) throw new RuleError('Tick at least one permission')
    await this.db.system(async (tx) => {
      await this.ownerOnly(tx, me)
      if (Object.values(ORG_ROLES[me.kind]).some((r) => r.label.toLowerCase() === input.name.toLowerCase()) || (await tx.row(`SELECT 1 FROM core.custom_roles WHERE org_id = $1 AND lower(name) = lower($2) AND id IS DISTINCT FROM $3`, [me.orgId, input.name, input.id ?? null]))) throw new RuleError('A role with this name already exists')
      const before = input.id ? await must(tx.row(`SELECT actions FROM core.custom_roles WHERE id = $1 AND org_id = $2`, [input.id, me.orgId]), 'Role') : undefined
      if (input.id) await tx.rows(`UPDATE core.custom_roles SET name = $2, actions = $3 WHERE id = $1`, [input.id, input.name, actions])
      else await tx.rows(`INSERT INTO core.custom_roles (org_id, name, actions) VALUES ($1, $2, $3)`, [me.orgId, input.name, actions])
      await recordEvent(tx, me, { type: 'team.role_saved', subject: ['organization', me.orgId], summary: `Role "${input.name}" ${input.id ? 'changed' : 'created'}`, details: { before: before?.actions.join(', '), after: actions.join(', ') } })
    })
  }
  /** A role in use is only deleted once its people have another. */
  async removeRole(me: Actor<OrgKind>, id: string, replacement?: string): Promise<void> {
    await this.db.system(async (tx) => {
      await this.ownerOnly(tx, me)
      const role = await must(tx.row(`SELECT name FROM core.custom_roles WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, me.orgId]), 'Role')
      const holders = await tx.rows(`SELECT user_id FROM core.memberships WHERE org_id = $1 AND custom_role_id = $2`, [me.orgId, id])
      if (holders.length) {
        if (!replacement) throw new RuleError(`${holders.length} ${holders.length === 1 ? 'person has' : 'people have'} this role. Choose what they get instead.`)
        for (const h of holders) await this.give(tx, me, h.user_id, replacement, id)
      }
      await tx.rows(`DELETE FROM core.custom_roles WHERE id = $1`, [id])
      await recordEvent(tx, me, { type: 'team.role_deleted', subject: ['organization', me.orgId], summary: `Role "${role.name}" deleted` })
    })
  }
  /** Gives someone a custom role (by id) or a built-in one (by key). */
  private async give(tx: Tx, me: Actor<OrgKind>, userId: string, role: string, leaving?: string): Promise<string> {
    const person = await this.manageable(tx, me, userId)
    const built = ORG_ROLES[me.kind][role]
    const custom = built ? undefined : await must(tx.row(`SELECT name FROM core.custom_roles WHERE id::text = $1 AND org_id = $2 AND id::text <> $3`, [role, me.orgId, leaving ?? '']), 'Role')
    if (role === 'owner') throw new RuleError('Choose a role other than owner')
    if (person.role === 'owner') await this.keepsOneInCharge(tx, me, person)
    await tx.rows(`UPDATE core.memberships SET role = $3, custom_role_id = $4 WHERE org_id = $1 AND user_id = $2`, [me.orgId, userId, built ? role : 'member', built ? null : role])
    await tx.rows(`UPDATE core.api_keys SET role = $3 WHERE org_id = $1 AND user_id = $2`, [me.orgId, userId, built ? role : 'member'])
    const label = (built?.label ?? custom!.name) as string
    await notify(tx, { orgId: me.orgId, userId, category: 'team', title: `Your role is now ${label}`, email: true })
    await recordEvent(tx, me, { type: 'team.role_changed', subject: ['user', userId], summary: 'Team role changed', details: { before: person.label, after: label } })
    return label
  }
  async giveRole(me: Actor<OrgKind>, userId: string, role: string): Promise<void> {
    await this.db.system(async (tx) => { await this.ownerOnly(tx, me); await this.give(tx, me, userId, role) })
  }
  /** Adds or takes away single permissions for one person. Where both are asked for, the removal wins. */
  async setExceptions(me: Actor<OrgKind>, userId: string, granted: string[], removed: string[]): Promise<void> {
    await this.db.system(async (tx) => {
      await this.ownerOnly(tx, me)
      const person = await this.manageable(tx, me, userId)
      if (person.role === 'owner') throw new RuleError('An owner is never restricted')
      const no = this.picked(removed), yes = this.picked(granted).filter((a) => !no.includes(a))
      await tx.rows(`UPDATE core.memberships SET granted = $3, removed = $4 WHERE org_id = $1 AND user_id = $2`, [me.orgId, userId, yes, no])
      const said = (g: readonly string[], r: readonly string[]) => [g.length && `added ${g.join(', ')}`, r.length && `removed ${r.join(', ')}`].filter(Boolean).join('; ') || 'none'
      await recordEvent(tx, me, { type: 'team.exceptions', subject: ['user', userId], summary: 'Permissions of one person changed', details: { before: said(person.granted, person.removed), after: said(yes, no) } })
    })
  }
  private async ownerOnly(tx: Tx, me: Actor<OrgKind>): Promise<void> {
    await requireActive(tx, me)
    if (me.role !== 'owner') throw new RuleError('Only an owner can change roles and permissions')
  }
  /** The products the people in a unit may promote. An empty list opens everything again. */
  async setTeamProducts(me: Actor<OrgKind>, teamId: string, productIds: string[]): Promise<void> {
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      const team = await must(tx.row(`SELECT name FROM core.teams WHERE id = $1 AND org_id = $2 FOR UPDATE`, [teamId, me.orgId]), 'Team')
      await tx.rows(`DELETE FROM core.team_products WHERE team_id = $1`, [teamId])
      for (const p of productIds) await tx.rows(`INSERT INTO core.team_products (team_id, product_id) SELECT $1, product_id FROM core.partnerships WHERE partner_org_id = $2 AND product_id = $3 AND status = 'approved' ON CONFLICT DO NOTHING`, [teamId, me.orgId, p])
      await recordEvent(tx, me, { type: 'team.products', subject: ['organization', me.orgId], summary: `Products of "${team.name}" changed`, details: { after: productIds.length ? `${productIds.length} chosen` : 'All products' } })
    })
  }
  /** Who changed what about people, roles and referrals, newest first. */
  history(me: Actor<OrgKind>) {
    return this.db.system((tx) => tx.rows(`SELECT e.id::int, e.at, e.summary, e.details->>'before' AS before, e.details->>'after' AS after, a.name AS by, coalesce(u.name, l.company_name) AS about
      FROM core.domain_events e LEFT JOIN core.users a ON a.id = e.actor_user_id LEFT JOIN core.users u ON e.subject_type = 'user' AND u.id = e.subject_id LEFT JOIN core.leads l ON e.subject_type = 'lead' AND l.id = e.subject_id
      WHERE e.actor_org_id = $1 AND (e.type LIKE 'team.%' OR e.type = 'lead.reassigned') ORDER BY e.id DESC LIMIT 200`, [me.orgId]))
  }
  async setVisibility(me: Actor<OrgKind>, memberSees: 'own' | 'team' | 'all'): Promise<void> {
    await this.db.system(async (tx) => {
      await tx.rows(`UPDATE core.organizations SET member_sees = $2 WHERE id = $1`, [me.orgId, memberSees])
      await recordEvent(tx, me, { type: 'team.visibility', subject: ['organization', me.orgId], summary: 'Who sees which referrals was changed', details: { memberSees } })
    })
  }
  /** Whether this person can open a record, asked before they change it. */
  async canSee(actor: Actor<OrgKind>, view: 'leads' | 'deals' | 'demos' | 'quotes' | 'prospects' | 'tasks', id: string): Promise<boolean> {
    return !!(await this.db.run({ as: 'partner', orgId: actor.orgId, userId: actor.userId }, (tx) => tx.row(`SELECT 1 FROM partner_api.${view} WHERE id = $1`, [id])))
  }

  // Suspension and closing ------------------------------------------------------------
  /** A suspended account asks to be looked at again, and an account asks to be closed. The desk decides both. */
  async ask(me: Actor, what: 'reactivation' | 'closing', reason: string): Promise<void> {
    await this.db.system(async (tx) => {
      const org = await must(tx.row(`SELECT status, reactivation_asked_at, close_asked_at FROM core.organizations WHERE id = $1 FOR UPDATE`, [me.orgId]), 'Account')
      if (what === 'reactivation' && org.status !== 'suspended') throw new RuleError('Your account is not suspended')
      if (what === 'reactivation' ? org.reactivation_asked_at : org.close_asked_at) throw new RuleError('You have already asked. We will answer by email.')
      await tx.rows(`UPDATE core.organizations SET ${what === 'reactivation' ? 'reactivation_asked_at' : 'close_asked_at'} = now() WHERE id = $1`, [me.orgId])
      await openTask(tx, { key: `${what}:${me.orgId}:${Date.now()}`, kind: what === 'reactivation' ? 'review_reactivation' : 'close_account', title: `${me.orgName} asks ${what === 'reactivation' ? 'to be reactivated' : 'to close the account'}: ${reason}`.slice(0, 300), dueAt: addDays(new Date(), 2) })
      await recordEvent(tx, me, { type: `organization.${what}_asked`, subject: ['organization', me.orgId], summary: what === 'reactivation' ? 'Reactivation asked' : 'Closing asked', details: { reason } })
    })
  }
  async keepAccount(me: Actor): Promise<void> {
    await this.db.system(async (tx) => {
      await must(tx.row(`UPDATE core.organizations SET close_asked_at = NULL WHERE id = $1 AND close_asked_at IS NOT NULL RETURNING id`, [me.orgId]), 'Request')
      await recordEvent(tx, me, { type: 'organization.closing_withdrawn', subject: ['organization', me.orgId], summary: 'Closing request withdrawn' })
    })
  }

  // Accounts --------------------------------------------------------------------------
  accounts(userId: string) {
    return this.db.system((tx) => tx.rows(`SELECT o.id AS "orgId", o.name, o.account_type AS "accountType", m.role FROM core.memberships m JOIN core.organizations o ON o.id = m.org_id WHERE m.user_id = $1 AND m.status = 'active' ORDER BY o.account_type = 'individual' DESC, o.name`, [userId]))
  }
  /** Shows the other account. Nothing moves between them. */
  async switchTo(me: Actor<OrgKind>, orgId: string, sessionToken: string): Promise<void> {
    await this.db.system(async (tx) => {
      await must(tx.row(`SELECT 1 FROM core.memberships WHERE user_id = $1 AND org_id = $2 AND status = 'active'`, [me.userId, orgId]), 'Account')
      await tx.rows(`UPDATE core.sessions SET org_id = $3 WHERE token_hash = $1 AND user_id = $2`, [hashToken(sessionToken), me.userId, orgId])
    })
  }
  /** A member of an organization opens their own personal account beside it. */
  async openPersonal(me: Actor, country: string): Promise<void> {
    await this.db.system(async (tx) => {
      await tx.rows(`SELECT 1 FROM core.users WHERE id = $1 FOR UPDATE`, [me.userId])
      if (await tx.row(`SELECT 1 FROM core.memberships m JOIN core.organizations o ON o.id = m.org_id WHERE m.user_id = $1 AND o.account_type = 'individual'`, [me.userId])) throw new RuleError('You already have a personal account')
      const org = await must(tx.row(`INSERT INTO core.organizations (kind, name, country, partner_type, status, account_type, terms_accepted_at) VALUES ('partner', $1, $2, 'individual', 'pending', 'individual', now()) RETURNING id`, [me.userName, country]), 'Account')
      await tx.rows(`INSERT INTO core.memberships (user_id, org_id, role) VALUES ($1, $2, 'owner')`, [me.userId, org.id])
      await recordEvent(tx, { ...me, orgId: org.id, orgName: me.userName, role: 'owner' }, { type: 'organization.registered', subject: ['organization', org.id], summary: 'New partner registered', details: { name: me.userName, personal: true } })
    })
  }

  // API keys ----------------------------------------------------------------------
  async createKey(me: Actor, name: string, test = false): Promise<{ key: string }> {
    const key = `${test ? 'key_test_' : 'key_'}${randomBytes(32).toString('base64url')}`
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      if (!(await planOf(tx, me.orgId))?.api_access) throw new RuleError('API access is not part of your plan')
      await tx.rows(`INSERT INTO core.api_keys (key_hash, org_id, user_id, name, hint, role) VALUES ($1, $2, $3, $4, $5, $6)`, [hashToken(key), me.orgId, me.userId, name, `${test ? 'test ' : ''}…${key.slice(-4)}`, me.role])
      await recordEvent(tx, me, { type: 'api_key.created', subject: ['organization', me.orgId], summary: test ? 'Test key created' : 'API key created', details: { name } })
    })
    return { key }
  }
  async revokeKey(me: Actor, id: string): Promise<void> {
    await must(this.db.system((tx) => tx.row(`UPDATE core.api_keys SET revoked_at = now() WHERE id = $1 AND org_id = $2 AND revoked_at IS NULL RETURNING id`, [id, me.orgId])), 'API key')
  }

  /**
   * Signs in the account with the same email as the Google account. It joins only where that address was confirmed here too,
   * so nobody can wait inside an account made with someone else's address. Two-step accounts keep using their code.
   */
  async googleLogin(code: string, redirectUri: string, device?: string): Promise<{ token: string } | { register: { email: string; name: string } }> {
    if (!googleReady()) throw new RuleError('Google sign-in is not set up')
    const person = await googlePerson(code, redirectUri, new Date()).catch((e: Error) => { console.error(e); throw new RuleError('Google sign-in did not work. Try again, or use your password.') })
    return this.db.system(async (tx) => {
      const user = await tx.row(`SELECT u.id, u.totp_on, u.email_verified_at, m.org_id FROM core.users u LEFT JOIN core.memberships m ON m.user_id = u.id AND m.status = 'active' WHERE u.email = $1
        ORDER BY (SELECT o.account_type FROM core.organizations o WHERE o.id = m.org_id) = 'individual' LIMIT 1`, [person.email])
      if (!user) return { register: person }
      if (!user.email_verified_at) throw new RuleError('Confirm your email address first: sign in with your password and use the link we sent')
      if (user.totp_on) throw new RuleError('Your account uses two-step sign-in. Sign in with your password and code.')
      if (!user.org_id) throw new RuleError('This account is not active')
      await tx.rows(`INSERT INTO core.sign_ins (user_id, device, ok) VALUES ($1, $2, true)`, [user.id, device ?? null])
      return { token: await this.startSession(tx, user.id as string, user.org_id as string, device) }
    })
  }

  /** Sends a six-figure code. Only one a minute, so the button cannot be used to run up a bill or to bother someone. */
  async sendPhoneCode(userId: string): Promise<void> {
    if (!smsReady()) throw new RuleError('Text messages are not set up yet')
    const code = String(randomInt(1_000_000)).padStart(6, '0'), now = this.clock.now()
    const to = await this.db.system(async (tx) => {
      const u = await must(tx.row(`SELECT phone FROM core.users WHERE id = $1 FOR UPDATE`, [userId]), 'Account')
      const phone = international(u.phone ?? '')
      if (!phone) throw new RuleError('Save your mobile number first, with the country code, for example +880 1712 345678')
      if (await tx.row(`SELECT 1 FROM core.phone_codes WHERE user_id = $1 AND sent_at > $2::timestamptz - interval '1 minute'`, [userId, now])) throw new RuleError('A code was just sent. Wait a minute before asking again.')
      await tx.rows(`INSERT INTO core.phone_codes (user_id, phone, code_hash, sent_at, expires_at) VALUES ($1, $2, $3, $4, $4::timestamptz + interval '10 minutes')
        ON CONFLICT (user_id) DO UPDATE SET phone = excluded.phone, code_hash = excluded.code_hash, sent_at = excluded.sent_at, expires_at = excluded.expires_at, tries = 0`, [userId, u.phone, hashToken(`${userId}:${code}`), now])
      return phone
    })
    await sendSms(to, `${code} is your verification code. It works for 10 minutes. Do not share it.`).catch((e) => { console.error(e); throw new RuleError('The text message could not be sent. Try again in a few minutes.') })
  }

  /** Five guesses for one code. The count is saved even when the guess is wrong. */
  async verifyPhone(userId: string, code: string): Promise<void> {
    const ok = await this.db.system(async (tx) => {
      const row = await tx.row(`UPDATE core.phone_codes p SET tries = tries + 1 FROM core.users u WHERE p.user_id = $1 AND u.id = p.user_id AND u.phone = p.phone AND p.expires_at > $2 AND p.tries < 5 RETURNING p.code_hash`, [userId, this.clock.now()])
      if (!row || !(row.code_hash as Buffer).equals(hashToken(`${userId}:${code}`))) return false
      await tx.rows(`UPDATE core.users SET phone_verified_at = $2 WHERE id = $1`, [userId, this.clock.now()])
      await tx.rows(`DELETE FROM core.phone_codes WHERE user_id = $1`, [userId])
      return true
    })
    if (!ok) throw new RuleError('This code is wrong or has run out. Check it, or ask for a new one.')
  }

  /** Keeps only a scrambled form of the mark, only for partners, and only while the setting is on. */
  async markDevice(email: string, mark?: string): Promise<void> {
    if (!mark) return
    await this.db.system(async (tx) => {
      if (!(await setting(tx, 'device_matching'))) return
      await tx.rows(`INSERT INTO core.device_marks (user_id, mark_hash, seen_at) SELECT DISTINCT u.id, $2::bytea, $3::timestamptz FROM core.users u JOIN core.memberships m ON m.user_id = u.id JOIN core.organizations o ON o.id = m.org_id AND o.kind = 'partner' WHERE u.email = $1
        ON CONFLICT (user_id, mark_hash) DO UPDATE SET seen_at = excluded.seen_at`, [email, hashToken(mark.slice(0, 100)), this.clock.now()])
    })
  }

  async login(email: string, password: string, code?: string, device?: string, ip = ''): Promise<{ token: string }> {
    // Wrong tries are counted for the account and for the address they come from.
    const mine = `login:${email}`, from = process.env.RATE_LIMITS === 'off' || !ip ? undefined : `login-from:${ip}`
    if (await counted(mine) >= MAX_ATTEMPTS || (from && await counted(from) >= MAX_FROM_ONE_ADDRESS)) throw new HttpException('Too many attempts. Try again in 15 minutes.', 429)
    const user = await this.db.system((tx) => tx.row(
      `SELECT u.id, u.password_hash, u.totp_on, m.org_id FROM core.users u JOIN core.memberships m ON m.user_id = u.id WHERE u.email = $1 AND m.status = 'active' ORDER BY (SELECT o.account_type FROM core.organizations o WHERE o.id = m.org_id) = 'individual' LIMIT 1`, [email]))
    // Check a password even for unknown emails, so timing does not reveal who has an account.
    const ok = await passwordMatches(password, user?.password_hash ?? (await DUMMY))
    const failed = async (message: string) => {
      await count(mine, WINDOW_MINUTES)
      if (from) await count(from, WINDOW_MINUTES)
      if (user) await this.db.system((tx) => tx.rows(`INSERT INTO core.sign_ins (user_id, device, ok) VALUES ($1, $2, false)`, [user.id, device ?? null]))
      return new UnauthorizedException(message)
    }
    if (!user || !ok) throw await failed('Email or password is incorrect')
    if (user.totp_on) {
      if (!code) throw new HttpException({ message: 'Enter the code from your authenticator app', needCode: true }, 401)
      if (!(await this.useCode(user.id, code))) throw new HttpException({ message: (await failed('That code is not right')).message, needCode: true }, 401)
    }
    await forget(mine)
    return { token: await this.db.system(async (tx) => {
      await tx.rows(`INSERT INTO core.sign_ins (user_id, device, ok) VALUES ($1, $2, true)`, [user.id, device ?? null])
      return this.startSession(tx, user.id, user.org_id, device)
    }) }
  }

  /** A code works once: an app code by its time step, a backup code by being removed. */
  private useCode(userId: string, code: string): Promise<boolean> {
    return this.db.system(async (tx) => {
      const u = await tx.row(`SELECT totp_sealed, totp_step FROM core.users WHERE id = $1 FOR UPDATE`, [userId])
      const clean = code.replace(/[\s-]/g, '').toUpperCase()
      const step = u?.totp_sealed ? matchStep(unseal<string>(u.totp_sealed, userId), clean, Date.now(), Number(u.totp_step ?? -1)) : undefined
      if (step !== undefined) return !!(await tx.row(`UPDATE core.users SET totp_step = $2 WHERE id = $1 RETURNING id`, [userId, step]))
      return !!(await tx.row(`UPDATE core.users SET backup_codes = array_remove(backup_codes, $2) WHERE id = $1 AND $2 = ANY (backup_codes) RETURNING id`, [userId, hashToken(clean)]))
    })
  }
  /** Gives a key and backup codes. Sign-in does not ask for them until a first code proves the app has the key. */
  async startTwoStep(me: Actor<OrgKind>): Promise<{ link: string; secret: string }> {
    const secret = newSecret(), codes = Array.from({ length: 8 }, () => randomBytes(5).toString('hex').toUpperCase())
    const u = await this.db.system(async (tx) => {
      const row = await must(tx.row(`SELECT email, totp_on FROM core.users WHERE id = $1 FOR UPDATE`, [me.userId]), 'Account')
      if (row.totp_on) throw new RuleError('Two-step sign-in is already on')
      await tx.rows(`UPDATE core.users SET totp_sealed = $2, totp_step = NULL, backup_codes = $3 WHERE id = $1`, [me.userId, seal(secret, me.userId), codes.map(hashToken)])
      return row
    })
    return { link: `otpauth://totp/Partner%20Platform:${encodeURIComponent(u.email)}?secret=${secret}&issuer=Partner%20Platform`, secret: `Key: ${secret}. Backup codes, each works once: ${codes.join(' ')}` }
  }
  async confirmTwoStep(me: Actor<OrgKind>, code: string): Promise<void> {
    if (!(await this.useCode(me.userId, code))) throw new RuleError('That code is not right. Check the key in your app.')
    await this.db.system((tx) => tx.rows(`UPDATE core.users SET totp_on = true WHERE id = $1 AND totp_sealed IS NOT NULL`, [me.userId]))
  }
  async stopTwoStep(me: Actor<OrgKind>, password: string): Promise<void> {
    const can = me.can ?? []
    const { value } = await must(this.db.system((tx) => tx.row(`SELECT value FROM core.settings WHERE key = 'require_two_step'`)), 'Setting')
    if (value === 1 && (me.kind === 'platform' || can.includes('money') || can.includes('pay'))) throw new RuleError('Your role needs two-step sign-in, so it cannot be turned off')
    await this.db.system(async (tx) => {
      const u = await must(tx.row(`SELECT password_hash FROM core.users WHERE id = $1`, [me.userId]), 'Account')
      if (!(await passwordMatches(password, u.password_hash))) throw new RuleError('That password is not right')
      await tx.rows(`UPDATE core.users SET totp_on = false, totp_sealed = NULL, totp_step = NULL, backup_codes = '{}' WHERE id = $1`, [me.userId])
    })
  }

  // Devices ---------------------------------------------------------------------------
  security(userId: string, token: string) {
    return this.db.system(async (tx) => ({
      twoStep: !!(await tx.row(`SELECT totp_on FROM core.users WHERE id = $1`, [userId]))?.totp_on,
      sessions: await tx.rows(`SELECT id, device, created_at, token_hash = $2 AS here FROM core.sessions WHERE user_id = $1 AND expires_at > now() ORDER BY created_at DESC`, [userId, hashToken(token)]),
      signIns: await tx.rows(`SELECT id::int, at, device, ok FROM core.sign_ins WHERE user_id = $1 ORDER BY at DESC LIMIT 20`, [userId]),
    }))
  }
  async endSession(userId: string, id: string): Promise<void> {
    await this.db.system((tx) => must(tx.row(`DELETE FROM core.sessions WHERE id = $1 AND user_id = $2 RETURNING id`, [id, userId]), 'Device'))
  }
  async endOtherSessions(userId: string, token: string): Promise<void> {
    await this.db.system((tx) => tx.rows(`DELETE FROM core.sessions WHERE user_id = $1 AND token_hash <> $2`, [userId, hashToken(token)]))
  }
  /** For someone who lost their phone and backup codes. The desk checks who is asking first, and writes down how. */
  async resetTwoStep(me: Actor, userId: string, reason: string): Promise<void> {
    if (userId === me.userId) throw new RuleError('Ask a colleague to reset your own')
    await this.db.system(async (tx) => {
      const u = await must(tx.row(`SELECT u.email, u.name, m.org_id, o.kind FROM core.users u JOIN core.memberships m ON m.user_id = u.id JOIN core.organizations o ON o.id = m.org_id WHERE u.id = $1 AND m.status = 'active' ORDER BY o.kind = 'platform' DESC LIMIT 1`, [userId]), 'Person')
      if (!(await tx.row(`UPDATE core.users SET totp_on = false, totp_sealed = NULL, totp_step = NULL, backup_codes = '{}' WHERE id = $1 AND totp_on RETURNING id`, [userId]))) throw new RuleError('Two-step sign-in is not on for this person')
      await tx.rows(`DELETE FROM core.sessions WHERE user_id = $1`, [userId])
      await queueEmail(tx, { to: u.email, template: 'update', values: { name: u.name, title: 'Two-step sign-in was reset for your account. Sign in and set it up again. If you did not ask for this, tell us at once.' } })
      await recordEvent(tx, me, { type: 'two_step.reset', subject: ['organization', u.org_id], summary: `Two-step sign-in reset for ${u.name}`, details: { userId, reason } })
    })
  }

  /** Everything held about the person themselves, to keep or take elsewhere. */
  myData(userId: string) {
    return this.db.system(async (tx) => ({
      profile: await tx.row(`SELECT name, email, phone, address, date_of_birth, notify_email, created_at, email_verified_at FROM core.users WHERE id = $1`, [userId]),
      accounts: await tx.rows(`SELECT o.name, o.kind, o.account_type, m.role, m.joined_at FROM core.memberships m JOIN core.organizations o ON o.id = m.org_id WHERE m.user_id = $1`, [userId]),
      signIns: await tx.rows(`SELECT at, device, ok FROM core.sign_ins WHERE user_id = $1 ORDER BY at DESC`, [userId]),
      referralsRegistered: await tx.rows(`SELECT company_name, country, submitted_at FROM core.leads WHERE created_by = $1 ORDER BY submitted_at`, [userId]),
      notesWritten: await tx.rows(`SELECT body, created_at FROM core.comments WHERE user_id = $1 ORDER BY created_at`, [userId]),
    }))
  }

  async logout(token: string): Promise<void> {
    await this.db.system((tx) => tx.rows(`DELETE FROM core.sessions WHERE token_hash = $1`, [hashToken(token)]))
  }

  async actorFor(token: string): Promise<Actor<OrgKind> | undefined> {
    if (token.startsWith('key_')) {
      const k = await this.db.system((tx) => tx.row(
        `UPDATE core.api_keys k SET last_used_at = now() FROM core.users u, core.organizations o, core.memberships m LEFT JOIN core.custom_roles cr ON cr.id = m.custom_role_id
         WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND u.id = k.user_id AND o.id = k.org_id AND m.user_id = k.user_id AND m.org_id = k.org_id AND m.status = 'active'
           AND (SELECT p.api_access FROM core.plans p WHERE p.id = coalesce(o.plan_id, (SELECT d.id FROM core.plans d WHERE d.kind = o.kind AND d.is_default)))
         RETURNING u.id, u.name, o.id AS org_id, o.name AS org_name, o.kind, k.role, m.role AS now_role, cr.actions AS custom, m.granted, m.removed, ${NEEDS_TWO_STEP}`, [hashToken(token)]))
      if (!k) return undefined
      // A key never does more than its maker may do today.
      const now = effective(k.kind, k.now_role, k)
      return { userId: k.id, userName: k.name, orgId: k.org_id, orgName: k.org_name, kind: k.kind, role: k.role, can: effective(k.kind, k.role).filter((x) => now.includes(x)), setUpTwoStep: needsTwoStep(k, now) }
    }
    const r = await this.db.system((tx) => tx.row(
      `SELECT u.id, u.name, o.id AS org_id, o.name AS org_name, o.kind, m.role, cr.actions AS custom, m.granted, m.removed, ${NEEDS_TWO_STEP}
       FROM core.sessions s JOIN core.users u ON u.id = s.user_id JOIN core.organizations o ON o.id = s.org_id
       JOIN core.memberships m ON m.user_id = u.id AND m.org_id = o.id AND m.status = 'active' LEFT JOIN core.custom_roles cr ON cr.id = m.custom_role_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`, [hashToken(token)]))
    if (!r) return undefined
    const can = effective(r.kind, r.role, r)
    return { userId: r.id, userName: r.name, orgId: r.org_id, orgName: r.org_name, kind: r.kind, role: r.role, can, setUpTwoStep: needsTwoStep(r, can) }
  }

  private async startSession(tx: Tx, userId: string, orgId: string, device?: string): Promise<string> {
    const token = randomBytes(32).toString('base64url')
    await tx.rows(`INSERT INTO core.sessions (token_hash, user_id, org_id, expires_at, device) VALUES ($1, $2, $3, now() + make_interval(days => $4), $5)`, [hashToken(token), userId, orgId, SESSION_DAYS, device ?? null])
    return token
  }

  /** Approve, suspend or reactivate an organization. */
  async setOrgStatus(actor: Actor, orgId: string, status: 'active' | 'suspended', reason?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const org = await must(tx.row(`SELECT status, kind FROM core.organizations WHERE id = $1 FOR UPDATE`, [orgId]), 'Organization')
      if (org.kind === 'platform' || orgId === HOUSE) throw new RuleError('This organization cannot be changed')
      if (status === 'suspended' && !reason) throw new RuleError('Give a reason for the suspension')
      await tx.rows(`UPDATE core.organizations SET status = $2, status_reason = $3, reactivation_asked_at = NULL, close_asked_at = CASE WHEN $2 = 'active' THEN NULL ELSE close_asked_at END WHERE id = $1`, [orgId, status, status === 'suspended' ? reason : null])
      const admins = await tx.rows(`SELECT u.id, u.email FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = $1 AND m.role IN ('owner', 'admin')`, [orgId])
      const title = status === 'active' ? 'Your account is approved' : `Your account is suspended: ${reason}. Sign in to ask for another look.`
      for (const a of admins) await queueEmail(tx, { to: a.email, orgId, template: 'update', values: { title } })
      // The same news waits under Notifications. It was emailed just above.
      await notify(tx, { orgId, title, category: 'security', place: 'account' })
      await recordEvent(tx, actor, { type: 'organization.status_changed', subject: ['organization', orgId], summary: `Organization ${status === 'active' ? 'approved' : 'suspended'}`, details: { from: org.status, to: status, reason } })
    })
  }
}

/** The plan an organization is on: its own, or the default for its kind. */
export const planOf = (tx: Tx, orgId: string) => tx.row(`SELECT p.* FROM core.organizations o JOIN core.plans p ON p.id = coalesce(o.plan_id, (SELECT d.id FROM core.plans d WHERE d.kind = o.kind AND d.is_default)) WHERE o.id = $1`, [orgId])
