import type { Row, Tx } from '@app/db'
import { addDays, customerHealth } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { SalesService } from '../insights/sales.service.ts'
import { type Actor, Clock, Db, must, notifyDesk, openTask, queueEmail, recordEvent, RuleError } from '../shared/core.ts'
import { portalLink } from './links.ts'

/** How every buying customer is doing. For a partner, only what was sold through that partner counts. */
export async function healthOf(tx: Tx, now: Date, only: { customerId?: string; partnerId?: string } = {}) {
  const rows = await tx.rows(
    `SELECT c.id, c.name, min(d.id::text) AS deal_id, count(DISTINCT i.id)::int AS overdue, count(DISTINCT t.id)::int AS tickets, coalesce(bool_or(t.kind = 'cancel'), false) AS leaving, min(r.stars)::int AS rating, bool_or(o.status = 'cancelled') AS cancelled,
            max(extract(epoch FROM $1 - o.created_at) / 86400) FILTER (WHERE o.delivered_at IS NULL AND o.status = 'active')::int AS undelivered
     FROM core.customers c JOIN core.orders o ON o.customer_id = c.id JOIN core.opportunities d ON d.id = o.opportunity_id LEFT JOIN core.ratings r ON r.order_id = o.id
     LEFT JOIN core.invoices i ON i.order_id = o.id AND i.status = 'open' AND i.due_at < $1
     LEFT JOIN core.tickets t ON t.customer_id = c.id AND t.status <> 'resolved' AND ($3::uuid IS NULL OR (t.opportunity_id = d.id AND t.kind <> 'privacy'))
     WHERE ($2::uuid IS NULL OR c.id = $2) AND ($3::uuid IS NULL OR d.partner_org_id = $3) GROUP BY c.id`, [now, only.customerId ?? null, only.partnerId ?? null])
  return rows.map((c) => ({ id: c.id as string, name: c.name as string, dealId: c.deal_id as string, ...customerHealth({ overdueInvoices: c.overdue, openTickets: c.tickets, rating: c.rating, cancelled: c.cancelled, undeliveredDays: c.undelivered, wantsToCancel: c.leaving }) }))
}
const team = (tx: Tx) => tx.rows(`SELECT u.id, u.name FROM core.memberships m JOIN core.users u ON u.id = m.user_id JOIN core.organizations o ON o.id = m.org_id WHERE o.kind = 'platform' ORDER BY u.name`)

/** Everything about one customer in one place, and the plan to keep them. */
@Injectable()
export class AccountsService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(SalesService) private sales: SalesService) {}

  list() {
    return this.db.system(async (tx) => {
      const health = new Map((await healthOf(tx, this.clock.now())).map((h) => [h.id, h]))
      return {
        customers: (await tx.rows(`SELECT c.id, c.name, c.country, c.next_check_in, u.name AS manager, count(DISTINCT d.id)::int AS deals, count(DISTINCT o.id) FILTER (WHERE o.status = 'active')::int AS active, min(st.renews_at) AS renews_at, count(DISTINCT o.id)::int AS orders,
            array_agg(DISTINCT CASE WHEN l.partner_org_id = core.house() THEN 'Direct' ELSE po.name END) AS sold_by
          FROM core.customers c JOIN core.leads l ON l.customer_id = c.id JOIN core.organizations po ON po.id = l.partner_org_id LEFT JOIN core.opportunities d ON d.lead_id = l.id LEFT JOIN core.orders o ON o.opportunity_id = d.id LEFT JOIN core.order_state st ON st.order_id = o.id
          LEFT JOIN core.users u ON u.id = c.manager_id GROUP BY c.id, u.name ORDER BY count(o.id) FILTER (WHERE o.status = 'active') > 0 DESC, c.name LIMIT 1000`)).map((c) => ({ ...c, health: health.get(c.id)?.health ?? null, reasons: health.get(c.id)?.reasons ?? [] })),
        // Signed up, but nobody has opened a lead for them yet.
        registered: await tx.rows(`SELECT o.id, o.name, o.country, o.created_at, p.name AS partner_name, u.name AS contact_name, u.email AS contact_email, u.email_verified_at IS NOT NULL AS confirmed,
            (SELECT array_agg(x.name ORDER BY x.name) FROM core.saved_products s JOIN core.products x ON x.id = s.product_id WHERE s.org_id = o.id) AS saved
          FROM core.organizations o JOIN LATERAL (SELECT u.name, u.email, u.email_verified_at FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = o.id ORDER BY m.role = 'admin' DESC, u.created_at LIMIT 1) u ON true LEFT JOIN core.organizations p ON p.id = o.referred_partner_id
          WHERE o.kind = 'customer' AND NOT EXISTS (SELECT 1 FROM core.leads l JOIN core.account_emails a ON a.email = l.contact_email WHERE a.org_id = o.id) ORDER BY o.created_at DESC LIMIT 200`),
      }
    })
  }

  async one(id: string, me: Actor) {
    const [page, { totals, lines }] = await Promise.all([this.db.run({ as: 'system', userId: me.userId }, async (tx) => {
      const customer = await must(tx.row(`SELECT * FROM core.customers WHERE id = $1`, [id]), 'Customer')
      const deals = await tx.rows(`SELECT d.id, d.ref, d.stage_type, d.stage_key, d.workflow, d.created_at, p.name AS product_name, CASE WHEN d.partner_org_id = core.house() THEN 'Direct sales' ELSE po.name END AS partner_name, l.contact_name, l.contact_email, l.contact_phone
        FROM core.opportunities d JOIN core.products p ON p.id = d.product_id JOIN core.leads l ON l.id = d.lead_id JOIN core.organizations po ON po.id = d.partner_org_id WHERE d.customer_id = $1 ORDER BY d.created_at DESC`, [id])
      const ids = deals.map((d) => d.id)
      return {
        customer, deals, team: await team(tx), health: (await healthOf(tx, this.clock.now(), { customerId: id }))[0] ?? null,
        people: await tx.rows(`SELECT DISTINCT ON (contact_email) contact_name AS name, contact_email AS email, contact_phone AS phone FROM core.leads WHERE customer_id = $1 ORDER BY contact_email, submitted_at DESC`, [id]),
        accounts: await tx.rows(`SELECT DISTINCT o.id, o.name, o.created_at FROM core.leads l JOIN core.account_emails a ON a.email = l.contact_email JOIN core.organizations o ON o.id = a.org_id WHERE l.customer_id = $1 AND o.kind = 'customer'`, [id]),
        leads: await tx.rows(`SELECT l.id, l.ref, l.status, l.submitted_at, p.name AS product_name FROM core.leads l JOIN core.products p ON p.id = l.product_id WHERE l.customer_id = $1 AND NOT EXISTS (SELECT 1 FROM core.opportunities d WHERE d.lead_id = l.id) ORDER BY l.submitted_at DESC`, [id]),
        orders: await tx.rows(`SELECT o.id, o.ref, o.opportunity_id, o.quantity, o.billing, o.currency, o.status, o.delivered_at, o.cancel_reason, o.created_at, st.renews_at, st.stars, p.name AS product_name, so.name AS supplier_name, i.base_minor, i.supplier_minor
          FROM core.orders o JOIN core.order_state st ON st.order_id = o.id JOIN core.products p ON p.id = o.product_id JOIN core.supplier_offers f ON f.id = o.offer_id JOIN core.organizations so ON so.id = f.supplier_org_id
          LEFT JOIN LATERAL (SELECT base_minor, supplier_minor FROM core.invoices WHERE order_id = o.id ORDER BY period_no DESC LIMIT 1) i ON true WHERE o.customer_id = $1 ORDER BY o.status = 'active' DESC, o.created_at DESC`, [id]),
        invoices: await tx.rows(`SELECT i.id, i.ref, i.status, i.total_minor, i.currency, i.due_at, i.paid_at, o.opportunity_id FROM core.invoices i JOIN core.orders o ON o.id = i.order_id WHERE o.customer_id = $1 ORDER BY i.created_at DESC LIMIT 50`, [id]),
        meetings: await tx.rows(`SELECT m.id, m.ref, m.kind, m.opportunity_id, m.status, m.mode, m.starts_at, m.minutes, m.preferred_times, m.outcome, m.rating, u.name AS presenter FROM core.demos m LEFT JOIN core.users u ON u.id = m.presenter_id
          WHERE m.opportunity_id = ANY($1) OR (m.opportunity_id IS NULL AND m.contact_email IN (SELECT contact_email FROM core.leads WHERE customer_id = $2)) ORDER BY m.starts_at DESC NULLS FIRST LIMIT 30`, [ids, id]),
        // Notes between the team and a partner are not talks with the customer.
        conversations: await tx.rows(`SELECT id, subject, last_at, unread FROM core.conversation_list WHERE kind <> 'team' AND (opportunity_id = ANY($1) OR contact_email IN (SELECT contact_email FROM core.leads WHERE customer_id = $2)) ORDER BY last_at DESC LIMIT 20`, [ids, id]),
        tickets: await tx.rows(`SELECT id, ref, kind, subject, status, due_at, created_at FROM core.tickets WHERE customer_id = $1 ORDER BY status = 'resolved', created_at DESC LIMIT 50`, [id]),
      }
    }), this.sales.report({ customer: id })])
    return { ...page, totals, payments: lines.length }
  }

  /** Who looks after the customer, and how often the team checks in. */
  async plan(me: Actor, id: string, p: { managerId?: string; checkInDays?: number; nextCheckIn?: string }): Promise<void> {
    const today = this.clock.now().toISOString().slice(0, 10)
    if (p.nextCheckIn && !p.checkInDays) throw new RuleError('Choose how often you want to check in')
    if (p.nextCheckIn && p.nextCheckIn < today) throw new RuleError('The next check-in cannot be in the past')
    await this.db.system(async (tx) => {
      const c = await must(tx.row(`SELECT * FROM core.customers WHERE id = $1 FOR UPDATE`, [id]), 'Customer')
      const manager = p.managerId ? await must(Promise.resolve((await team(tx)).find((u) => u.id === p.managerId)), 'Team member') : undefined
      await tx.rows(`UPDATE core.customers SET manager_id = $2, check_in_days = $3, next_check_in = $4 WHERE id = $1`, [id, manager?.id ?? null, p.checkInDays ?? null, p.checkInDays ? p.nextCheckIn ?? addDays(this.clock.now(), p.checkInDays).toISOString().slice(0, 10) : null])
      if (manager && manager.id !== c.manager_id && manager.id !== me.userId) await notifyDesk(tx, { userId: manager.id, title: `You now look after ${c.name}`, place: `customers/${id}` })
      await recordEvent(tx, me, { type: 'customer.plan', subject: ['customer', id], summary: `Care plan for ${c.name} changed`, details: { manager: manager?.name ?? null, checkInDays: p.checkInDays ?? null } })
    })
  }

  /** On the planned day the customer is invited to pick a time, and whoever looks after them gets a task. */
  async checkIns(tx: Tx): Promise<void> {
    const now = this.clock.now()
    const due = await tx.rows(
      `SELECT c.id, c.name, c.manager_id, c.check_in_days, c.next_check_in::text AS day, d.id AS deal_id, d.partner_org_id, l.contact_name, l.contact_email,
              EXISTS (SELECT 1 FROM core.demos m JOIN core.opportunities x ON x.id = m.opportunity_id WHERE x.customer_id = c.id AND m.kind = 'review' AND m.status IN ('scheduled', 'confirmed') AND m.starts_at > $1) AS planned
       FROM core.customers c JOIN LATERAL (SELECT d.* FROM core.opportunities d JOIN core.orders o ON o.opportunity_id = d.id AND o.status = 'active' WHERE d.customer_id = c.id ORDER BY o.created_at DESC LIMIT 1) d ON true JOIN core.leads l ON l.id = d.lead_id
       WHERE c.next_check_in <= $1::date FOR UPDATE OF c`, [now])
    for (const c of due) {
      // After a long pause the next one is counted from today, so nobody gets several invitations at once.
      await tx.rows(`UPDATE core.customers SET next_check_in = $2 WHERE id = $1`, [c.id, addDays(now, c.check_in_days).toISOString().slice(0, 10)])
      if (c.planned) continue
      await openTask(tx, { key: `checkin:${c.id}:${c.day}`, kind: 'check_in', title: `Check in with ${c.name}`, opportunityId: c.deal_id, assigneeId: c.manager_id, dueAt: addDays(now, 7) })
      await notifyDesk(tx, { userId: c.manager_id ?? undefined, action: c.manager_id ? undefined : 'support', title: `Time to check in with ${c.name}`, place: `customers/${c.id}` })
      await queueEmail(tx, { to: c.contact_email, template: 'check_in', values: { name: c.contact_name, link: await portalLink(tx, c.id, c.partner_org_id, now, '#demos') } })
    }
  }

  // A partner's own customers ----------------------------------------------------------
  partnerList(me: Actor) {
    return this.withHealth(me, (tx) => tx.rows(`SELECT c.id, c.name, c.country, c.since, c.manager, c.next_check_in, (SELECT count(*)::int FROM partner_api.orders o WHERE o.opportunity_id = ANY(c.deals) AND o.status = 'active') AS active, (SELECT min(o.renews_at) FROM partner_api.orders o WHERE o.opportunity_id = ANY(c.deals)) AS renews_at FROM partner_api.customers c ORDER BY c.name`))
  }
  async partnerOne(me: Actor, id: string) {
    const page = await this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, async (tx) => {
      const customer = await must(tx.row(`SELECT * FROM partner_api.customers WHERE id = $1`, [id]), 'Customer'), of = [customer.deals]
      return {
        customer, deals: await tx.rows(`SELECT id, ref, product_name, stage_key, stage_type, workflow, created_at FROM partner_api.deals WHERE id = ANY($1) ORDER BY created_at DESC`, of),
        orders: await tx.rows(`SELECT * FROM partner_api.orders WHERE opportunity_id = ANY($1) ORDER BY status = 'active' DESC, created_at DESC`, of),
        invoices: await tx.rows(`SELECT * FROM partner_api.customer_invoices WHERE opportunity_id = ANY($1) ORDER BY created_at DESC LIMIT 50`, of),
        earned: await tx.rows(`SELECT currency, sum(amount_minor)::bigint AS amount FROM partner_api.earnings WHERE opportunity_id = ANY($1) GROUP BY currency ORDER BY currency`, of),
        meetings: await tx.rows(`SELECT * FROM partner_api.demos WHERE opportunity_id = ANY($1) ORDER BY starts_at DESC NULLS FIRST LIMIT 30`, of),
        conversations: await tx.rows(`SELECT id, subject, last_at, unread FROM partner_api.conversations WHERE kind <> 'team' AND opportunity_id = ANY($1) ORDER BY last_at DESC LIMIT 20`, of),
        tickets: await tx.rows(`SELECT id, ref, kind, subject, status, created_at FROM partner_api.tickets WHERE opportunity_id = ANY($1) ORDER BY status = 'resolved', created_at DESC LIMIT 50`, of),
      }
    })
    const [health] = await this.db.system((tx) => healthOf(tx, this.clock.now(), { customerId: id, partnerId: me.orgId }))
    return { ...page, health: health && { health: health.health, reasons: health.reasons } }
  }
  private async withHealth(me: Actor, read: (tx: Tx) => Promise<Row[]>) {
    const rows = await this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, read), health = new Map((await this.db.system((tx) => healthOf(tx, this.clock.now(), { partnerId: me.orgId }))).map((h) => [h.id, h]))
    return rows.map((c) => ({ ...c, health: health.get(c.id)?.health ?? null, reasons: health.get(c.id)?.reasons ?? [] }))
  }
}
