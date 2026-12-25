import { sendReports } from './portals/reports.controller.ts'
import { remindOverdue } from './portals/office.controller.ts'
import { CalendarService } from './booking/calendar.service.ts'
import { SigningService } from './files/signing.service.ts'
import { CheckoutService } from './billing/checkout.service.ts'
import type { Tx } from '@app/db'
import { addDays } from '@app/domain'
import { Inject, Injectable, Logger } from '@nestjs/common'
import { bookFaults } from './billing/books.ts'
import { OrdersService } from './billing/orders.service.ts'
import { PayoutsService } from './billing/payouts.service.ts'
import { QuotesService } from './billing/quotes.service.ts'
import { CatalogueService } from './catalogue/catalogue.service.ts'
import { AccountsService } from './customers/accounts.service.ts'
import { portalLink } from './customers/links.ts'
import { DemosService } from './pipeline/demos.service.ts'
import { Clock, closeTask, Db, must, notify, notifyDesk, openTask, queueEmail, setting } from './shared/core.ts'
import { TicketsService } from './support/tickets.service.ts'
import { OrganizationService } from './account/organization.service.ts'

/** Everything that happens because time passed. Runs every minute; running it twice changes nothing. */
const ALERT_AFTER = 3
const jobTask = (name: string, since: Date) => `job:${name}:${since.getTime()}`

@Injectable()
export class SweepService {
  constructor(@Inject(CatalogueService) private catalogue: CatalogueService, @Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(OrdersService) private orders: OrdersService, @Inject(PayoutsService) private payouts: PayoutsService,
    @Inject(QuotesService) private quotes: QuotesService, @Inject(DemosService) private demos: DemosService, @Inject(TicketsService) private tickets: TicketsService, @Inject(OrganizationService) private organization: OrganizationService, @Inject(AccountsService) private accounts: AccountsService, @Inject(CheckoutService) private checkout: CheckoutService, @Inject(CalendarService) private calendars: CalendarService, @Inject(SigningService) private signing: SigningService) {}

  private log = new Logger('Sweep')

  /** Each job has its own transaction and lock, so a fault in one leaves the others finished. */
  async run(): Promise<{ invoices: number; released: number; expired: number; escalated: number; fees: number; failed: string[] }> {
    const failed: string[] = []
    const job = async (name: string, work: (tx: Tx) => Promise<unknown>): Promise<number> => {
      try {
        return await this.db.system(async (tx) => {
          const { free } = await must(tx.row(`SELECT pg_try_advisory_xact_lock(hashtext($1)) AS free`, [`sweep:${name}`]), 'Lock')
          if (!free) return 0
          const n = await work(tx)
          const before = await tx.row(`SELECT failed_since FROM core.job_runs WHERE name = $1`, [name])
          if (before?.failed_since) await closeTask(tx, jobTask(name, before.failed_since))
          await tx.rows(`INSERT INTO core.job_runs (name, last_run, last_ok) VALUES ($1, now(), now()) ON CONFLICT (name) DO UPDATE SET last_run = now(), last_ok = now(), failures = 0, failed_since = NULL, error = NULL`, [name])
          return typeof n === 'number' ? n : 0
        })
      } catch (e) {
        failed.push(name)
        this.log.error(`${name}: ${e instanceof Error ? e.stack : String(e)}`)
        await this.failure(name, e).catch((other) => this.log.error(other))
        return 0
      }
    }
    const invoices = await job('invoices', (tx) => this.orders.billDueOrders(tx))
    const released = await job('releases', (tx) => this.payouts.release(tx))
    const fees = await job('plan_fees', (tx) => this.payouts.chargePlans(tx))
    await job('gateway_payments', () => this.checkout.recheck())
    await job('overdue', () => remindOverdue(this.db, this.clock.now()))
    await job('report_emails', () => sendReports(this.db, this.clock.now()))
    await job('calendars', () => this.calendars.sync())
    await job('signatures', () => this.signing.collect())
    await job('quotes', (tx) => this.quotes.expire(tx))
    await job('demo_reminders', (tx) => this.demos.remind(tx))
    const expired = await job('lead_expiry', (tx) => this.payouts.expireLeads(tx))
    await job('follow_ups', (tx) => this.followUps(tx))
    await job('renewals', (tx) => this.renewals(tx))
    await job('campaigns', (tx) => this.catalogue.campaignEndings(tx, this.clock.now()))
    await job('check_ins', (tx) => this.accounts.checkIns(tx))
    await job('support_deadlines', (tx) => this.tickets.escalate(tx))
    await job('document_expiry', (tx) => this.organization.documentWarnings(tx))
    await job('organization_accounts', (tx) => this.organization.publish(tx))
    await job('data_retention', (tx) => this.retention(tx))
    await job('books_check', (tx) => this.checkBooks(tx))
    await job('training_reminders', (tx) => this.trainingReminders(tx))
    await job('late_items', (tx) => this.lateItems(tx))
    await job('old_limits', (tx) => tx.rows(`DELETE FROM core.rate_limits WHERE until < now() - interval '1 day'`))
    const escalated = await job('overdue_tasks', (tx) => this.payouts.escalate(tx))
    return { invoices, released, expired, escalated, fees, failed }
  }

  private booksDay?: string
  /** Once a day. A difference opens a task and tells the team at once. */
  private async checkBooks(tx: Tx): Promise<void> {
    const day = this.clock.now().toISOString().slice(0, 10)
    if (day === this.booksDay) return
    const faults = await bookFaults(tx)
    if (faults.length) {
      const title = `The books do not agree: ${faults[0]}${faults.length > 1 ? `, and ${faults.length - 1} more` : ''}`
      if (!(await tx.row(`SELECT 1 FROM core.tasks WHERE dedupe_key = $1`, [`books:${day}`]))) {
        await openTask(tx, { key: `books:${day}`, kind: 'system', title, dueAt: this.clock.now() })
        await notifyDesk(tx, { title, place: 'records', email: true, category: 'security', action: 'money' })
      }
    }
    this.booksDay = day
  }

  /** Forgets who to contact where nothing came of it. Sales, money and the record of who referred whom stay. */
  private async retention(tx: Tx): Promise<void> {
    const years = await setting(tx, 'retention_years')
    if (!years) return
    const now = this.clock.now(), before = new Date(Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate()))
    const gone = `contact_name = 'Removed', contact_email = 'removed@example.invalid', contact_phone = NULL`
    await tx.rows(`UPDATE core.leads l SET ${gone}, notes = NULL, website = NULL WHERE l.status IN ('rejected', 'expired') AND l.submitted_at < $1 AND l.contact_name <> 'Removed' AND NOT EXISTS (SELECT 1 FROM core.opportunities o WHERE o.lead_id = l.id)`, [before])
    await tx.rows(`UPDATE core.enquiries e SET ${gone}, message = 'Removed', website = NULL WHERE e.created_at < $1 AND e.contact_name <> 'Removed' AND NOT EXISTS (SELECT 1 FROM core.leads l WHERE l.enquiry_id = e.id AND l.contact_name <> 'Removed')`, [before])
    // A lost deal that never became an order.
    const lost = `FROM core.opportunities o WHERE o.stage_type = 'lost' AND o.closed_at < $1 AND NOT EXISTS (SELECT 1 FROM core.orders r WHERE r.opportunity_id = o.id)`
    await tx.rows(`UPDATE core.demos d SET contact_name = 'Removed', contact_email = 'removed@example.invalid' ${lost} AND o.id = d.opportunity_id AND d.contact_name <> 'Removed'`, [before])
    await tx.rows(`UPDATE core.leads l SET ${gone}, notes = NULL, website = NULL ${lost} AND o.lead_id = l.id AND l.contact_name <> 'Removed'`, [before])
    await tx.rows(`DELETE FROM core.prospect_contacts c USING core.prospects p WHERE p.id = c.prospect_id AND p.status = 'not_now' AND p.created_at < $1`, [before])
  }

  /** Flags a late setup step or a late document once: to the team, and to whoever is waiting. */
  private async lateItems(tx: Tx): Promise<void> {
    const now = this.clock.now(), today = now.toISOString().slice(0, 10)
    const steps = await tx.rows(`UPDATE core.onboarding_steps s SET flagged_at = $1 FROM core.orders o, core.opportunities d
      WHERE o.id = s.order_id AND d.id = o.opportunity_id AND s.done_at IS NULL AND s.flagged_at IS NULL AND s.due_on < $2::date AND o.status = 'active'
      RETURNING s.id, s.title, s.due_on::text AS due, d.id AS deal, d.ref, d.partner_org_id`, [now, today])
    for (const s of steps) {
      await openTask(tx, { key: `late_step:${s.id}`, kind: 'late_delivery', title: `Late setup step on ${s.ref}: ${s.title}, due ${s.due}`, opportunityId: s.deal, dueAt: now })
      if (s.partner_org_id) await notify(tx, { orgId: s.partner_org_id, title: `Setup is late on ${s.ref}: ${s.title}`, opportunityId: s.deal })
    }
    // When a supplier slips and another is ready for that product, say so once.
    for (const s of steps) {
      const b = await tx.row(`SELECT p.id, p.name, b.offer_id, o.name AS backup FROM core.onboarding_steps st JOIN core.orders r ON r.id = st.order_id JOIN core.products p ON p.id = r.product_id
        JOIN core.current_sources c ON c.product_id = p.id AND c.offer_id = r.offer_id JOIN core.product_backups b ON b.product_id = p.id JOIN core.supplier_offers f ON f.id = b.offer_id JOIN core.organizations o ON o.id = f.supplier_org_id
        WHERE st.id = $1 AND st.owner = 'supplier'`, [s.id])
      if (b) await openTask(tx, { key: `backup:${b.id}:${b.offer_id}`, kind: 'supplier_backup', title: `The supplier of ${b.name} is late. ${b.backup} is ready as backup.`, dueAt: now })
    }
    const documents = await tx.rows(`UPDATE core.document_requests r SET flagged_at = $1 FROM core.organizations o WHERE o.id = r.org_id AND r.done_at IS NULL AND r.flagged_at IS NULL AND r.due_on < $2::date
      RETURNING r.id, r.label, r.due_on::text AS due, o.name`, [now, today])
    for (const d of documents) await openTask(tx, { key: `late_document:${d.id}`, kind: 'late_document', title: `Late document from ${d.name}: ${d.label}, due ${d.due}`, dueAt: now })
  }

  /** Tells a seller 30, 7 and 1 days before selling stops: the changeover period ending, or a certificate running out. */
  private async trainingReminders(tx: Tx): Promise<void> {
    const now = this.clock.now()
    const due = await tx.rows(`WITH sellers AS (
        SELECT DISTINCT m.user_id, m.org_id, c.id AS course_id, c.title, c.published_at + interval '30 days' AS grace_ends, c.published_at, m.joined_at, ps.applied_at
        FROM core.memberships m JOIN core.partnerships ps ON ps.partner_org_id = m.org_id AND ps.status = 'approved'
        JOIN core.products p ON p.id = ps.product_id JOIN core.courses c ON c.status = 'published' AND (c.basic OR (c.product_id = p.id AND p.training_required))
        WHERE m.status = 'active'),
      stops AS (
        SELECT s.user_id, s.org_id, s.course_id, s.title,
          coalesce((SELECT max(r.expires_at) FROM core.course_results r WHERE r.user_id = s.user_id AND r.course_id = s.course_id AND r.passed AND NOT EXISTS (SELECT 1 FROM core.certificate_withdrawals w WHERE w.result_id = r.id)),
            CASE WHEN s.joined_at < s.published_at AND s.applied_at < s.published_at THEN s.grace_ends END) AS stops_at
        FROM sellers s)
      SELECT user_id, org_id, course_id, title, stops_at::date::text AS stops_on, ceil(extract(epoch FROM stops_at - $1) / 86400)::int AS left_days FROM stops WHERE stops_at > $1 AND stops_at <= $1 + interval '30 days'`, [now])
    for (const d of due) {
      const days = d.left_days <= 1 ? 1 : d.left_days <= 7 ? 7 : 30
      const first = await tx.row(`INSERT INTO core.training_reminders (user_id, course_id, stops_on, days) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING days`, [d.user_id, d.course_id, d.stops_on, days])
      if (first) await notify(tx, { orgId: d.org_id, userId: d.user_id, title: `Pass "${d.title}" by ${d.stops_on} to keep selling`, place: 'training', email: true })
    }
  }

  /** The third failure in a row asks for a person. One slip often passes by itself. */
  private async failure(name: string, error: unknown): Promise<void> {
    await this.db.system(async (tx) => {
      const r = await must(tx.row(`INSERT INTO core.job_runs AS j (name, last_run, failures, failed_since, error) VALUES ($1, now(), 1, now(), $2)
        ON CONFLICT (name) DO UPDATE SET last_run = now(), failures = j.failures + 1, failed_since = coalesce(j.failed_since, now()), error = $2 RETURNING failures, failed_since`, [name, String((error as Error).message).slice(0, 300)]), 'Job')
      if (r.failures !== ALERT_AFTER) return
      const title = `The "${name.replaceAll('_', ' ')}" job keeps failing`
      await openTask(tx, { key: jobTask(name, r.failed_since), kind: 'system', title, dueAt: this.clock.now() })
      await notifyDesk(tx, { title, place: 'records', email: true, category: 'security' })
    })
  }

  /** Quiet deals, and customers nobody has spoken to for two months, come back as a task for the partner. */
  private async followUps(tx: Tx): Promise<void> {
    const now = this.clock.now()
    const quiet = await tx.rows(
      `SELECT o.id, o.ref, o.partner_org_id, o.partner_user_id, o.last_activity_at, l.company_name, o.stage_type = 'won' AS customer FROM core.opportunities o JOIN core.leads l ON l.id = o.lead_id
       WHERE CASE WHEN o.stage_type = 'won' THEN o.last_activity_at < $2 AND EXISTS (SELECT 1 FROM core.orders x WHERE x.opportunity_id = o.id AND x.status = 'active') WHEN o.stage_type = 'lost' THEN false ELSE o.last_activity_at < $1 END
         AND NOT EXISTS (SELECT 1 FROM core.tasks t WHERE t.dedupe_key = 'stale:' || o.id || ':' || extract(epoch FROM o.last_activity_at)::bigint)`, [addDays(now, -(await setting(tx, 'follow_up_days'))), addDays(now, -60)])
    for (const d of quiet) {
      const title = d.customer ? `Check in with ${d.company_name}` : `No activity on ${d.ref} (${d.company_name}). What is next?`
      await openTask(tx, { key: `stale:${d.id}:${Math.round(d.last_activity_at.getTime() / 1000)}`, kind: 'follow_up', title, orgId: d.partner_org_id, opportunityId: d.id, dueAt: addDays(now, 1) })
      await notify(tx, { orgId: d.partner_org_id, action: 'deals', userId: d.partner_user_id ?? undefined, title, opportunityId: d.id, place: 'tasks' })
    }
  }

  private async renewals(tx: Tx): Promise<void> {
    const now = this.clock.now()
    const soon = await tx.rows(
      `SELECT o.id, o.ref, o.opportunity_id, o.customer_id, st.renews_at, p.name AS product, d.partner_org_id, l.company_name, l.contact_email, l.contact_name FROM core.orders o JOIN core.order_state st ON st.order_id = o.id JOIN core.products p ON p.id = o.product_id
       JOIN core.opportunities d ON d.id = o.opportunity_id JOIN core.leads l ON l.id = d.lead_id WHERE o.billing = 'annual' AND st.renews_at BETWEEN $1 AND $2 AND NOT EXISTS (SELECT 1 FROM core.tasks t WHERE t.dedupe_key = 'renewal:' || o.id || ':' || o.periods_billed)`, [now, addDays(now, await setting(tx, 'renewal_notice_days'))])
    for (const o of soon) {
      const { periods_billed } = await must(tx.row(`SELECT periods_billed FROM core.orders WHERE id = $1`, [o.id]), 'Order')
      const key = `renewal:${o.id}:${periods_billed}`
      await openTask(tx, { key, kind: 'renewal', title: `${o.company_name} renews ${o.product} on ${o.renews_at.toISOString().slice(0, 10)}`, orgId: o.partner_org_id, opportunityId: o.opportunity_id, dueAt: o.renews_at })
      await openTask(tx, { key: `${key}:desk`, kind: 'renewal', title: `${o.company_name} renews ${o.product} on ${o.renews_at.toISOString().slice(0, 10)}`, opportunityId: o.opportunity_id, dueAt: o.renews_at })
      await queueEmail(tx, { to: o.contact_email, template: 'renewal', values: { name: o.contact_name, product: o.product, date: o.renews_at.toISOString().slice(0, 10), link: await portalLink(tx, o.customer_id, o.partner_org_id, now) } })
    }
  }
}
