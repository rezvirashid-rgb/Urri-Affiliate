import type { Tx } from '@app/db'
import { addDays } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { OrdersService } from './billing/orders.service.ts'
import { PayoutsService } from './billing/payouts.service.ts'
import { QuotesService } from './billing/quotes.service.ts'
import { CatalogueService } from './catalogue/catalogue.service.ts'
import { AccountsService } from './customers/accounts.service.ts'
import { portalLink } from './customers/links.ts'
import { DemosService } from './pipeline/demos.service.ts'
import { Clock, Db, must, notify, openTask, queueEmail, setting } from './shared/core.ts'
import { TicketsService } from './support/tickets.service.ts'
import { OrganizationService } from './account/organization.service.ts'

/** Everything that happens because time passed. Runs every minute; running it twice changes nothing. */
@Injectable()
export class SweepService {
  constructor(@Inject(CatalogueService) private catalogue: CatalogueService, @Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(OrdersService) private orders: OrdersService, @Inject(PayoutsService) private payouts: PayoutsService,
    @Inject(QuotesService) private quotes: QuotesService, @Inject(DemosService) private demos: DemosService, @Inject(TicketsService) private tickets: TicketsService, @Inject(OrganizationService) private organization: OrganizationService, @Inject(AccountsService) private accounts: AccountsService) {}

  async run(): Promise<{ invoices: number; released: number; expired: number; escalated: number; fees: number } | null> {
    return this.db.system(async (tx) => {
      const { free } = await must(tx.row(`SELECT pg_try_advisory_xact_lock(hashtext('sweep')) AS free`), 'Lock')
      if (!free) return null
      const invoices = await this.orders.billDueOrders(tx), released = await this.payouts.release(tx), fees = await this.payouts.chargePlans(tx)
      await this.quotes.expire(tx)
      await this.demos.remind(tx)
      const expired = await this.payouts.expireLeads(tx)
      await this.followUps(tx)
      await this.renewals(tx)
      await this.catalogue.campaignEndings(tx, this.clock.now())
      await this.accounts.checkIns(tx)
      await this.tickets.escalate(tx)
      await this.organization.documentWarnings(tx)
      await this.organization.publish(tx)
      return { invoices, released, expired, escalated: await this.payouts.escalate(tx), fees }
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
