import type { Row, Tx } from '@app/db'
import { addBusinessDays, screenText } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { assertHidden, hiddenNames } from '../catalogue/catalogue.service.ts'
import { type Actor, Clock, Db, must, NotFound, notify, notifyDesk, openTask, queueEmail, recordEvent, RuleError } from '../shared/core.ts'

export const TICKET_KINDS = ['support', 'complaint', 'expansion', 'change', 'cancel', 'renewal', 'lead_dispute', 'attribution_dispute', 'commission_dispute', 'violation', 'appeal', 'co_marketing', 'privacy', 'other'] as const
export type TicketKind = (typeof TICKET_KINDS)[number]
export type Priority = 'low' | 'normal' | 'high'
/** Working days until the platform must have answered. */
const ANSWER_IN: Record<Priority, number> = { high: 1, normal: 2, low: 5 }
/** A signed-in person, or the customer behind a private link. */
export type Asker = Actor | { kind: 'customer'; customerId: string; partnerOrgId: string }
export interface TicketInput { kind: TicketKind; subject: string; body: string; priority: Priority; dealId?: string; orderId?: string; leadId?: string; payableId?: string; appealsId?: string }

/** Support requests, disputes, reports and appeals share one record, one clock and one conversation. */
@Injectable()
export class TicketsService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  async open(who: Asker, t: TicketInput): Promise<{ id: string; ref: string }> {
    const now = this.clock.now()
    await this.assertMine(who, t)
    return this.db.system(async (tx) => {
      const customer = who.kind === 'customer'
      const payable = t.payableId ? await must(tx.row(`SELECT y.*, coalesce(o.opportunity_id, y.opportunity_id) AS deal FROM core.payables y LEFT JOIN core.orders o ON o.id = y.order_id WHERE y.id = $1 FOR UPDATE OF y`, [t.payableId]), 'Earning') : undefined
      const order = t.orderId ? await must(tx.row(`SELECT opportunity_id FROM core.orders WHERE id = $1`, [t.orderId]), 'Order') : undefined
      const lead = t.leadId ? await must(tx.row(`SELECT o.id FROM core.leads l LEFT JOIN core.opportunities o ON o.lead_id = l.id WHERE l.id = $1`, [t.leadId]), 'Lead') : undefined
      const dealId = t.dealId ?? order?.opportunity_id ?? payable?.deal ?? lead?.id ?? null
      if (t.kind === 'appeal') {
        const first = await must(tx.row(`SELECT status, kind FROM core.tickets WHERE id = $1`, [t.appealsId]), 'Decision')
        if (first.status !== 'resolved') throw new RuleError('You can appeal once a decision has been made')
        if (first.kind === 'appeal') throw new RuleError('A decision on an appeal is final')
        if (await tx.row(`SELECT 1 FROM core.tickets WHERE appeals_id = $1`, [t.appealsId])) throw new RuleError('This decision has already been appealed')
      }
      // Someone who wants to leave is answered first, by whoever looks after them.
      const priority = customer && t.kind === 'cancel' ? 'high' : t.priority
      const manager = customer ? (await tx.row(`SELECT manager_id FROM core.customers WHERE id = $1`, [who.customerId]))?.manager_id ?? null : null
      const ticket = await must(tx.row(
        `INSERT INTO core.tickets (kind, opened_by, org_id, user_id, customer_id, opportunity_id, order_id, payable_id, lead_id, appeals_id, subject, priority, shared_with_partner, due_at, created_at, assignee_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id, ref`,
        [t.kind, who.kind, customer ? null : who.orgId, customer ? null : who.userId, customer ? who.customerId : null, dealId, t.orderId ?? null, t.payableId ?? null, t.leadId ?? null, t.appealsId ?? null, t.subject, priority,
          // The partner also hears a customer's question. Privacy requests stay with the desk.
          customer && t.kind !== 'privacy', addBusinessDays(now, ANSWER_IN[priority], 'BD'), now, manager]), 'Ticket')
      await tx.rows(`INSERT INTO core.ticket_messages (ticket_id, sender_kind, org_id, user_id, body, created_at) VALUES ($1, $2, $3, $4, $5, $6)`, [ticket.id, who.kind, customer ? null : who.orgId, customer ? null : who.userId, t.body, now])
      if (t.kind === 'commission_dispute' && payable && ['pending', 'approved', 'payable'].includes(payable.status) && !payable.reverses_id) {
        await tx.rows(`UPDATE core.payables SET status = 'disputed', hold_reason = $2 WHERE (id = $1 OR reverses_id = $1) AND status = $3`, [payable.id, `Disputed in ${ticket.ref}`, payable.status])
      }
      if (customer && t.kind !== 'privacy' && dealId) await this.tellSides(tx, dealId, `New customer request ${ticket.ref}`)
      await recordEvent(tx, customer ? 'customer' : who, { type: 'ticket.opened', subject: ['ticket', ticket.id], opportunityId: dealId, summary: `${ticket.ref} opened`, details: { kind: t.kind, subject: t.subject } })
      return { id: ticket.id, ref: ticket.ref }
    })
  }

  /** Everything a ticket points at must be visible to the person opening it. */
  private async assertMine(who: Asker, t: TicketInput): Promise<void> {
    if (who.kind === 'platform') return
    if (t.kind === 'appeal' && !t.appealsId) throw new RuleError('Choose the decision you want to appeal')
    if (who.kind === 'customer') {
      await this.db.run({ as: 'customer', customerId: who.customerId, partnerId: who.partnerOrgId }, async (tx) => {
        // Without a choice, the request belongs to the newest deal, so the right partner sees it.
        if (!t.orderId && !t.dealId) t.dealId = (await must(tx.row(`SELECT id FROM customer_api.deals ORDER BY created_at DESC LIMIT 1`), 'Order')).id
        if (t.orderId) await must(tx.row(`SELECT id FROM customer_api.account_orders WHERE id = $1`, [t.orderId]), 'Order')
        if (t.dealId) await must(tx.row(`SELECT id FROM customer_api.deals WHERE id = $1`, [t.dealId]), 'Order')
      })
      return
    }
    const { kind } = who
    await this.db.run({ as: kind, orgId: who.orgId, userId: who.userId }, async (tx) => {
      const refs: Array<[string | undefined, string, string]> = [[t.dealId, 'deals', 'Deal'], [t.orderId, 'orders', 'Order'], [t.leadId, 'leads', 'Lead'], [t.payableId, 'earnings', 'Earning']]
      for (const [id, view, name] of refs) if (id) await must(tx.row(`SELECT id FROM ${kind}_api.${view} WHERE id = $1`, [id]), name)
      if (t.appealsId) await must(tx.row(`SELECT id FROM ${kind}_api.tickets WHERE id = $1 AND mine`, [t.appealsId]), 'Decision')
    })
  }

  async reply(who: Asker, ticketId: string, body: string, internal = false): Promise<{ status: 'delivered' | 'held' }> {
    if (who.kind !== 'platform') {
      const seen = who.kind === 'customer'
        ? await this.db.run({ as: 'customer', customerId: who.customerId, partnerId: who.partnerOrgId }, (tx) => tx.row(`SELECT id FROM customer_api.tickets WHERE id = $1`, [ticketId]))
        : await this.db.run({ as: who.kind, orgId: who.orgId, userId: who.userId }, (tx) => tx.row(`SELECT id FROM ${who.kind}_api.tickets WHERE id = $1`, [ticketId]))
      if (!seen) throw new NotFound('Ticket')
    }
    const now = this.clock.now()
    return this.db.system(async (tx) => {
      const t = await must(tx.row(`SELECT t.*, o.product_id, o.partner_org_id, o.supplier_org_id FROM core.tickets t LEFT JOIN core.opportunities o ON o.id = t.opportunity_id WHERE t.id = $1 FOR UPDATE OF t`, [ticketId]), 'Ticket')
      if (t.status === 'resolved') throw new RuleError('This request is closed. Open a new one if you still need help.')
      if (who.kind === 'platform' && !internal && t.product_id) await assertHidden(tx, t.product_id, [body])
      // Only a partner's words to a customer need the filter.
      const crosses = who.kind === 'partner' && t.org_id !== who.orgId
      const names = t.product_id ? await hiddenNames(tx, t.product_id) : []
      const status = crosses && names.length && screenText(body, { supplierIdentifiers: names }).length ? 'held' as const : 'delivered' as const
      const m = await must(tx.row(`INSERT INTO core.ticket_messages (ticket_id, sender_kind, org_id, user_id, body, internal, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [ticketId, who.kind, who.kind === 'customer' ? null : who.orgId, who.kind === 'customer' ? null : who.userId, body, internal, status, now]), 'Message')
      if (internal) return { status }
      if (status === 'held') { await openTask(tx, { key: `ticket-message:${m.id}`, kind: 'review_message', title: `Check a reply on ${t.ref}`, opportunityId: t.opportunity_id, dueAt: addBusinessDays(now, 1, 'BD') }); return { status } }
      const fromOpener = who.kind === 'customer' ? t.opened_by === 'customer' : t.org_id === who.orgId
      await tx.rows(`UPDATE core.tickets SET status = $2, first_reply_at = coalesce(first_reply_at, $3) WHERE id = $1`, [ticketId, fromOpener ? 'open' : 'waiting', fromOpener ? null : now])
      if (!fromOpener) await this.tellOpener(tx, t, `New reply on ${t.ref}`)
      return { status }
    })
  }

  async reviewReply(me: Actor, messageId: string, decision: 'release' | 'block', edited?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const m = await must(tx.row(`SELECT m.*, t.ref, t.opportunity_id, o.product_id FROM core.ticket_messages m JOIN core.tickets t ON t.id = m.ticket_id LEFT JOIN core.opportunities o ON o.id = t.opportunity_id WHERE m.id = $1 FOR UPDATE OF m`, [messageId]), 'Message')
      if (m.status !== 'held') throw new RuleError('This message has already been reviewed')
      if (decision === 'release' && m.product_id) await assertHidden(tx, m.product_id, [edited ?? m.body])
      await tx.rows(`UPDATE core.ticket_messages SET status = $2, released_body = $3 WHERE id = $1`, [messageId, decision === 'release' ? 'delivered' : 'blocked', decision === 'release' ? (edited ?? null) : null])
      await tx.rows(`UPDATE core.tasks SET status = 'done', done_by = $2, done_at = now() WHERE dedupe_key = $1`, [`ticket-message:${messageId}`, me.userId])
      await recordEvent(tx, me, { type: decision === 'release' ? 'ticket.reply_released' : 'ticket.reply_blocked', subject: ['ticket', m.ticket_id], opportunityId: m.opportunity_id, summary: `Reply on ${m.ref} ${decision === 'release' ? 'released' : 'blocked'}` })
    })
  }

  async update(me: Actor, id: string, u: { priority?: Priority; assigneeId?: string; shareWithPartner?: boolean }): Promise<void> {
    await this.db.system(async (tx) => {
      const t = await must(tx.row(`SELECT t.*, o.product_id FROM core.tickets t LEFT JOIN core.opportunities o ON o.id = t.opportunity_id WHERE t.id = $1 FOR UPDATE OF t`, [id]), 'Ticket')
      if (u.shareWithPartner && !t.shared_with_partner && t.product_id) {
        // Earlier words were not written for the partner, so they are checked before the partner can read them.
        const all = await tx.rows(`SELECT body, released_body FROM core.ticket_messages WHERE ticket_id = $1 AND NOT internal AND status = 'delivered'`, [id])
        await assertHidden(tx, t.product_id, [t.subject, ...all.map((m) => m.released_body ?? m.body)])
      }
      if (u.assigneeId) await must(tx.row(`SELECT 1 FROM core.memberships WHERE org_id = $1 AND user_id = $2`, [me.orgId, u.assigneeId]), 'Team member')
      await tx.rows(`UPDATE core.tickets SET priority = coalesce($2, priority), assignee_id = coalesce($3, assignee_id), shared_with_partner = coalesce($4, shared_with_partner), due_at = CASE WHEN $2::text IS NULL OR $2 = priority THEN due_at ELSE $5 END WHERE id = $1`,
        [id, u.priority ?? null, u.assigneeId ?? null, u.shareWithPartner ?? null, addBusinessDays(t.created_at, ANSWER_IN[u.priority ?? t.priority as Priority], 'BD')])
      if (u.assigneeId && u.assigneeId !== me.userId) await notify(tx, { orgId: me.orgId, userId: u.assigneeId, title: `${t.ref} was assigned to you`, place: 'support' })
      await recordEvent(tx, me, { type: 'ticket.updated', subject: ['ticket', id], opportunityId: t.opportunity_id, summary: `${t.ref} updated`, details: { ...u } })
    })
  }

  /** Closes a request with the decision its opener will read. Money that was disputed is released or stays held by finance separately. */
  async resolve(me: Actor, id: string, resolution: string): Promise<void> {
    await this.db.system(async (tx) => {
      const t = await must(tx.row(`SELECT t.*, o.product_id FROM core.tickets t LEFT JOIN core.opportunities o ON o.id = t.opportunity_id WHERE t.id = $1 FOR UPDATE OF t`, [id]), 'Ticket')
      if (t.status === 'resolved') throw new RuleError('This request is already closed')
      if (t.product_id) await assertHidden(tx, t.product_id, [resolution])
      if (t.appeals_id) {
        const first = await tx.row(`SELECT actor_user_id FROM core.domain_events WHERE type = 'ticket.resolved' AND subject_id = $1`, [t.appeals_id])
        const others = await must(tx.row(`SELECT count(*)::int AS n FROM core.memberships WHERE org_id = $1 AND user_id <> $2`, [me.orgId, me.userId]), 'Team')
        if (first?.actor_user_id === me.userId && others.n > 0) throw new RuleError('Someone else on the team must decide an appeal')
      }
      const now = this.clock.now()
      await tx.rows(`UPDATE core.tickets SET status = 'resolved', resolution = $2, resolved_at = $3, first_reply_at = coalesce(first_reply_at, $3) WHERE id = $1`, [id, resolution, now])
      await tx.rows(`UPDATE core.tasks SET status = 'done', done_by = $2, done_at = now() WHERE dedupe_key = $1 AND status = 'open'`, [`ticket:${id}`, me.userId])
      await this.tellOpener(tx, t, `${t.ref} is resolved`)
      await recordEvent(tx, me, { type: 'ticket.resolved', subject: ['ticket', id], opportunityId: t.opportunity_id, summary: `${t.ref} resolved`, details: { resolution } })
    })
  }

  /** Requests nobody answered in time go to the top of the desk. */
  async escalate(tx: Tx): Promise<void> {
    const now = this.clock.now()
    for (const t of await tx.rows(`SELECT id, ref, subject, opportunity_id FROM core.tickets t WHERE status = 'open' AND due_at < $1 AND NOT EXISTS (SELECT 1 FROM core.tasks k WHERE k.dedupe_key = 'ticket:' || t.id)`, [now])) {
      await openTask(tx, { key: `ticket:${t.id}`, kind: 'overdue_ticket', title: `${t.ref} is waiting too long: ${t.subject}`, opportunityId: t.opportunity_id, dueAt: now })
    }
  }

  private async tellOpener(tx: Tx, t: Row, title: string): Promise<void> {
    if (t.org_id) return notify(tx, { orgId: t.org_id, userId: t.user_id, title, opportunityId: t.opportunity_id, place: 'support', email: true })
    const l = t.opportunity_id && await tx.row(`SELECT l.contact_email FROM core.leads l JOIN core.opportunities o ON o.lead_id = l.id WHERE o.id = $1`, [t.opportunity_id])
    if (l) await queueEmail(tx, { to: l.contact_email, template: 'customer_update', values: { title } })
  }
  private async tellSides(tx: Tx, dealId: string, title: string): Promise<void> {
    const d = await must(tx.row(`SELECT partner_org_id FROM core.opportunities WHERE id = $1`, [dealId]), 'Deal')
    const notice = { action: 'support', title, opportunityId: dealId, place: 'support', email: true } as const
    await notify(tx, { ...notice, orgId: d.partner_org_id })
    await notifyDesk(tx, notice)
  }
}
