import type { Row, Tx } from '@app/db'
import { addBusinessDays, ANSWER_ABOVE, effective, screenText } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { assertHidden, hiddenNames } from '../catalogue/catalogue.service.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { type Actor, appUrl, Clock, closeTask, Db, HOUSE, must, NotFound, notify, openTask, queueEmail, recordEvent, requireActive, RuleError, toJson } from '../shared/core.ts'
import { answerAddress } from './mail.ts'

/** A customer writes from their account, a private link or by email, so there may be no user. */
export interface CustomerWriter { kind: 'customer'; name: string; email: string; userId?: string; orgId?: string }
export type Writer = Actor | CustomerWriter
export type Side = 'customer' | 'team'
export interface NewConversation { kind: Side; subject: string; productId?: string | null; opportunityId?: string | null; enquiryId?: string | null; partnerOrgId?: string | null; contactName?: string | null; contactEmail?: string | null }

/** Everything customers, partners and the desk write to each other. The desk reads all of it. */
@Injectable()
export class ConversationsService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(LeadsService) private leads: LeadsService) {}

  open(tx: Tx, c: NewConversation): Promise<Row> {
    return must(tx.row(`INSERT INTO core.conversations (kind, subject, product_id, opportunity_id, enquiry_id, partner_org_id, contact_name, contact_email, created_at, last_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING *`,
      [c.kind, c.subject.slice(0, 200), c.productId ?? null, c.opportunityId ?? null, c.enquiryId ?? null, c.partnerOrgId ?? null, c.contactName ?? null, c.contactEmail ?? null, this.clock.now()]), 'Conversation')
  }

  /** Writes in a conversation. The caller has already proven that `who` may see it. */
  async post(who: Writer, id: string, body: string): Promise<{ status: string; id: string }> {
    return this.db.system(async (tx) => this.add(tx, who, await this.load(tx, id), body))
  }
  private load(tx: Tx, id: string): Promise<Row> { return must(tx.row(`SELECT * FROM core.conversations WHERE id = $1 FOR UPDATE`, [id]), 'Conversation') }

  /** Writes about a deal and starts the conversation if there is none yet. `side` decides whether the customer reads it. */
  async toDeal(who: Writer, dealId: string, side: Side, body: string): Promise<{ status: string; id: string }> {
    if (who.kind === 'partner') {
      const seen = await must(this.db.run({ as: 'partner', orgId: who.orgId, userId: who.userId }, (tx) => tx.row(`SELECT mine FROM partner_api.deals WHERE id = $1`, [dealId])), 'Deal')
      if (side === 'customer' && !seen.mine) throw new RuleError('Only the partner who introduced this customer writes to them')
    }
    return this.db.system(async (tx) => {
      const d = await must(tx.row(`SELECT o.id, o.ref, o.product_id, o.partner_org_id, p.name AS product, l.company_name, l.contact_name, l.contact_email FROM core.opportunities o JOIN core.products p ON p.id = o.product_id JOIN core.leads l ON l.id = o.lead_id WHERE o.id = $1 FOR UPDATE OF o`, [dealId]), 'Deal')
      const c = await tx.row(`SELECT * FROM core.conversations WHERE opportunity_id = $1 AND kind = $2`, [dealId, side])
        ?? await this.open(tx, { kind: side, subject: side === 'team' ? `${d.company_name}: ${d.product} (${d.ref})` : `${d.product} (${d.ref})`, productId: d.product_id, opportunityId: d.id, partnerOrgId: d.partner_org_id, ...(side === 'customer' && { contactName: d.contact_name, contactEmail: d.contact_email }) })
      return this.add(tx, who, c, body)
    })
  }
  /** Partner and desk, about anything that is not a deal. */
  async start(me: Actor, partnerOrgId: string, subject: string, body: string): Promise<{ status: string; id: string }> {
    return this.db.system(async (tx) => {
      await must(tx.row(`SELECT 1 FROM core.organizations WHERE id = $1 AND kind = 'partner' AND id <> $2`, [partnerOrgId, HOUSE]), 'Partner')
      await assertHidden(tx, null, [me.kind === 'platform' ? subject : null])
      return this.add(tx, me, await this.open(tx, { kind: 'team', subject, partnerOrgId }), body)
    })
  }

  /** `quiet`: the text is already announced in another way. */
  async add(tx: Tx, who: Writer, c: Row, body: string, more: { via?: 'web' | 'email'; quiet?: boolean } = {}): Promise<{ status: 'delivered' | 'held'; id: string }> {
    if (who.kind !== 'customer') await requireActive(tx, who)
    if (who.kind === 'platform') await assertHidden(tx, c.product_id, [body])
    const now = this.clock.now()
    // The desk reads a partner's words to itself, so those never wait. What the filter finds is kept for the desk to see.
    const findings = who.kind === 'platform' ? [] : screenText(body, { supplierIdentifiers: await hiddenNames(tx, c.product_id) })
    const status = c.kind === 'customer' && findings.some((f) => f.kind === 'supplier_name') ? 'held' as const : 'delivered' as const
    const name = who.kind === 'customer' ? who.name : who.userName
    const m = await must(tx.row(`INSERT INTO core.messages (conversation_id, user_id, org_id, sender_kind, sender_name, body, status, findings, via, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [c.id, who.userId ?? null, who.orgId ?? null, who.kind, name, body, status, toJson(findings), more.via ?? 'web', now]), 'Message')
    await tx.rows(`UPDATE core.conversations SET last_at = $2 WHERE id = $1`, [c.id, now])
    if (who.userId) await this.read(tx, c.id, who.userId)
    await recordEvent(tx, who.kind === 'customer' ? 'customer' : who, { type: `message.${status}`, subject: ['message', m.id], opportunityId: c.opportunity_id, partnerOrgId: c.partner_org_id, summary: status === 'held' ? 'Message held for a check' : 'Message sent', details: { findings, conversation: c.id } })
    if (who.kind === 'platform') await this.answered(tx, c.id)
    // Writing to a customer is real work on the deal.
    if (who.kind === 'partner' && c.kind === 'customer' && c.opportunity_id) await this.leads.touch(tx, (await must(tx.row(`SELECT lead_id FROM core.opportunities WHERE id = $1`, [c.opportunity_id]), 'Deal')).lead_id)
    if (status === 'held') await openTask(tx, { key: `message:${m.id}`, kind: 'review_message', title: `Check a message in "${c.subject}"`, opportunityId: c.opportunity_id, dueAt: addBusinessDays(now, 1, 'BD') })
    else if (!more.quiet) await this.tell(tx, c, m)
    return { status, id: c.id }
  }
  async read(tx: Tx, id: string, userId: string): Promise<void> {
    await tx.rows(`INSERT INTO core.conversation_reads (conversation_id, user_id, read_at) VALUES ($1, $2, $3) ON CONFLICT (conversation_id, user_id) DO UPDATE SET read_at = greatest(core.conversation_reads.read_at, excluded.read_at)`, [id, userId, this.clock.now()])
  }
  markRead(id: string, userId: string): Promise<void> { return this.db.system((tx) => this.read(tx, id, userId)) }
  private async answered(tx: Tx, id: string): Promise<void> {
    for (const t of await tx.rows(`SELECT dedupe_key FROM core.tasks WHERE status = 'open' AND dedupe_key LIKE 'reply:' || $1 || ':%'`, [id])) await closeTask(tx, t.dedupe_key)
  }

  /** Passes a message on to everyone in the conversation except its writer: in the app, and with the full text by email. */
  private async tell(tx: Tx, c: Row, m: Row): Promise<void> {
    const text: string = m.released_body ?? m.body, partner = c.partner_org_id && c.partner_org_id !== HOUSE ? c.partner_org_id as string : undefined
    const platform = await must(tx.row(`SELECT id, name FROM core.organizations WHERE kind = 'platform'`), 'Platform')
    const org = m.sender_kind === 'partner' ? (await must(tx.row(`SELECT name FROM core.organizations WHERE id = $1`, [m.org_id]), 'Partner')).name : undefined
    const sender = m.sender_kind === 'platform' ? platform.name : org ? `${m.sender_name}, ${org}` : m.sender_name
    const mail = (how: string) => ({ template: 'message', values: { subject: c.subject, sender, text, how }, replyTo: answerAddress(c.mail_key), above: answerAddress(c.mail_key) ? ANSWER_ABOVE : undefined })
    const byMail = answerAddress(c.mail_key) ? 'You can simply answer this email.' : ''
    const tellOrg = (orgId: string, base: string) => notify(tx, { orgId, action: 'deals', title: `${m.sender_name ?? 'Someone'} wrote: ${c.subject}`, place: `messages/${c.id}`, mail: mail([byMail, `Read and answer here: ${appUrl(`${base}/messages/${c.id}`)}`].filter(Boolean).join('\n')) })

    if (partner && partner !== m.org_id) await tellOrg(partner, '/partner')
    if (m.sender_kind !== 'platform' && (c.kind === 'team' || !partner)) {
      await tellOrg(platform.id, '/desk')
      if (c.kind === 'customer') await openTask(tx, { key: `reply:${c.id}:${m.id}`, kind: 'answer_customer', title: `Answer ${m.sender_name} about "${c.subject}"`, opportunityId: c.opportunity_id, dueAt: addBusinessDays(this.clock.now(), 1, 'BD') })
    }
    if (c.kind === 'customer' && m.sender_kind !== 'customer' && await this.mayMail(tx, c)) {
      const account = await tx.row(`SELECT 1 FROM core.account_emails WHERE email = $1`, [c.contact_email])
      const how = [byMail, account ? `Read and answer here: ${appUrl(`/my/messages/${c.id}`)}` : byMail ? '' : `To answer, create an account with this email address: ${appUrl('/register')}`, partner ? `${platform.name} can read and join this conversation.` : ''].filter(Boolean).join('\n')
      await queueEmail(tx, { to: c.contact_email, ...mail(how) })
    }
  }
  /** Someone who asked not to be emailed still gets answers to what they wrote. */
  async mayMail(tx: Tx, c: Row): Promise<boolean> {
    if (!c.opportunity_id || await tx.row(`SELECT 1 FROM core.messages WHERE conversation_id = $1 AND sender_kind = 'customer'`, [c.id])) return true
    const choice = await tx.row(`SELECT s.allowed FROM core.consents s JOIN core.opportunities o ON o.customer_id = s.customer_id AND o.partner_org_id = s.partner_org_id WHERE o.id = $1 AND s.channel = 'email' ORDER BY s.id DESC LIMIT 1`, [c.opportunity_id])
    return choice?.allowed !== false
  }

  async review(me: Actor, messageId: string, decision: 'release' | 'block', edited?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const m = await must(tx.row(`SELECT * FROM core.messages WHERE id = $1 FOR UPDATE`, [messageId]), 'Message')
      if (m.status !== 'held') throw new RuleError('This message has already been reviewed')
      const c = await this.load(tx, m.conversation_id)
      // Even a coordinator cannot release text that names a hidden company.
      if (decision === 'release') await assertHidden(tx, c.product_id, [edited ?? m.body])
      const text = decision === 'release' ? edited ?? null : null
      await tx.rows(`UPDATE core.messages SET status = $2, released_body = $3, decided_by = $4 WHERE id = $1`, [messageId, decision === 'release' ? 'delivered' : 'blocked', text, me.userId])
      await closeTask(tx, `message:${messageId}`)
      await recordEvent(tx, me, { type: decision === 'release' ? 'message.released' : 'message.blocked', subject: ['message', messageId], opportunityId: c.opportunity_id, summary: decision === 'release' ? 'Held message released' : 'Held message blocked', details: { edited: !!edited } })
      if (decision === 'release') {
        await tx.rows(`UPDATE core.conversations SET last_at = $2 WHERE id = $1`, [c.id, this.clock.now()])
        await this.tell(tx, c, { ...m, released_body: text })
      }
    })
  }

  /** Who this email address is in the conversation, if anyone. */
  async writer(tx: Tx, c: Row, email: string, name?: string): Promise<Writer | undefined> {
    if (c.kind === 'customer') {
      const u = await tx.row(`SELECT u.id, u.name, m.org_id FROM core.users u JOIN core.memberships m ON m.user_id = u.id JOIN core.organizations o ON o.id = m.org_id AND o.kind = 'customer' WHERE u.email = $1 AND u.email_verified_at IS NOT NULL`, [email])
      if (email === c.contact_email || (u && await tx.row(`SELECT 1 FROM core.account_emails WHERE org_id = $1 AND email = $2`, [u.org_id, c.contact_email]))) return { kind: 'customer', name: u?.name ?? (email === c.contact_email ? c.contact_name : undefined) ?? name ?? email, email, userId: u?.id, orgId: u?.org_id }
    }
    const staff = await this.colleague(tx, email)
    return staff && (staff.kind === 'platform' || staff.orgId === c.partner_org_id) ? staff : undefined
  }
  /** A partner's or the desk's own person who may work on deals. */
  async colleague(tx: Tx, email: string): Promise<Actor | undefined> {
    const u = await tx.row(`SELECT u.id, u.name, m.role, m.org_id, o.name AS org_name, o.kind, cr.actions AS custom, m.granted, m.removed FROM core.users u JOIN core.memberships m ON m.user_id = u.id JOIN core.organizations o ON o.id = m.org_id LEFT JOIN core.custom_roles cr ON cr.id = m.custom_role_id WHERE u.email = $1 AND o.kind IN ('platform', 'partner') AND o.status = 'active' LIMIT 1`, [email])
    const can = u && effective(u.kind as 'platform' | 'partner', u.role, u)
    if (!u || !can?.includes('deals')) return undefined
    return { userId: u.id, userName: u.name, orgId: u.org_id, orgName: u.org_name, kind: u.kind, role: u.role, can }
  }

  async oneFor(me: Actor, id: string): Promise<{ conversation: Row; messages: Row[]; mailed: boolean }> {
    if (me.kind !== 'partner') throw new NotFound('Conversation')
    const found = await this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, async (tx) => ({ conversation: await must(tx.row(`SELECT * FROM partner_api.conversations WHERE id = $1`, [id]), 'Conversation'), messages: await tx.rows(`SELECT * FROM partner_api.messages WHERE conversation_id = $1 ORDER BY created_at, seq`, [id]) }))
    await this.markRead(id, me.userId)
    return { ...found, mailed: await this.db.system(async (tx) => this.mayMail(tx, await must(tx.row(`SELECT * FROM core.conversations WHERE id = $1`, [id]), 'Conversation'))) }
  }
}
