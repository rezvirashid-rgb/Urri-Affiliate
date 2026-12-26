import { Controller, Get, HttpCode, Inject, Post, Put } from '@nestjs/common'
import { addDays } from '@app/domain'
import { z } from 'zod'
import { CatalogueService } from '../catalogue/catalogue.service.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { type Actor, Clock, Db, must, openTask, RuleError, setting } from '../shared/core.ts'
import { Audience, Id, Input, Me, optionalText, Query } from '../shared/http.ts'

const Ids = z.array(z.uuid()).min(1, 'Choose at least one').max(50)
const Many = async (ids: string[], one: (id: string) => Promise<unknown>) => {
  let done = 0
  const failed: string[] = []
  for (const id of ids) await one(id).then(() => done++, (e: Error) => failed.push(e.message))
  return { done, failed: failed.length, why: [...new Set(failed)].join('. ') }
}

/** Helpers for the platform team across the whole desk. */
@Audience('platform') @Controller('desk')
export class OfficeController {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(LeadsService) private leads: LeadsService, @Inject(CatalogueService) private catalogue: CatalogueService) {}

  /** One box over partners, customers, leads, deals and invoices. Money shows to money roles, and sales records stay with sales roles. */
  @Get('search') async search(@Me() me: Actor, @Query(z.object({ q: z.string().trim().max(100).default('') })) { q }: { q: string }) {
    if (q.length < 2) return { results: [] }
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`, sales = !['supplier_manager', 'product_manager'].includes(me.role), money = ['admin', 'operations', 'finance'].includes(me.role)
    const results = await this.db.system(async (tx) => [
      ...(await tx.rows(`SELECT 'Partner' AS what, '/desk/organizations/' || o.id AS path, o.name AS title, concat_ws(', ', o.ref, o.status) AS about FROM core.organizations o
        WHERE o.kind = 'partner' AND (o.name ILIKE $1 OR o.ref ILIKE $1 OR EXISTS (SELECT 1 FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = o.id AND (u.name ILIKE $1 OR u.email ILIKE $1))) ORDER BY o.name LIMIT 8`, [like])),
      ...(sales ? await tx.rows(`SELECT 'Customer' AS what, '/desk/customers/' || id AS path, name AS title, concat_ws(', ', domain, email) AS about FROM core.customers WHERE name ILIKE $1 OR domain ILIKE $1 OR email ILIKE $1 ORDER BY name LIMIT 8`, [like]) : []),
      ...(sales ? await tx.rows(`SELECT 'Lead' AS what, '/desk/leads#' || ref AS path, company_name AS title, concat_ws(', ', ref, contact_name, status) AS about FROM core.leads WHERE company_name ILIKE $1 OR ref ILIKE $1 OR contact_email ILIKE $1 OR contact_name ILIKE $1 ORDER BY submitted_at DESC LIMIT 8`, [like]) : []),
      ...(sales ? await tx.rows(`SELECT 'Deal' AS what, '/desk/deals/' || d.id AS path, l.company_name AS title, concat_ws(', ', d.ref, d.stage_key) AS about FROM core.opportunities d JOIN core.leads l ON l.id = d.lead_id WHERE d.ref ILIKE $1 OR l.company_name ILIKE $1 ORDER BY d.created_at DESC LIMIT 8`, [like]) : []),
      ...(money ? await tx.rows(`SELECT 'Invoice' AS what, '/desk/deals/' || o.opportunity_id AS path, i.ref AS title, concat_ws(', ', l.company_name, i.status, o.ref) AS about FROM core.invoices i JOIN core.orders o ON o.id = i.order_id
        JOIN core.opportunities d ON d.id = o.opportunity_id JOIN core.leads l ON l.id = d.lead_id WHERE i.ref ILIKE $1 OR o.ref ILIKE $1 OR l.company_name ILIKE $1 ORDER BY i.created_at DESC LIMIT 8`, [like]) : []),
    ])
    return { results }
  }

  @Post('leads/bulk/decision') @HttpCode(200) bulkLeads(@Me() me: Actor, @Input(z.object({ ids: Ids, decision: z.enum(['accepted', 'rejected', 'info_requested']), partnerMessage: optionalText() })) b: { ids: string[]; decision: 'accepted' | 'rejected' | 'info_requested'; partnerMessage?: string }) {
    return Many(b.ids, (id) => this.leads.decide(me, id, b.decision, b.partnerMessage, undefined))
  }
  @Post('partnerships/bulk/decision') @HttpCode(200) bulkPartnerships(@Me() me: Actor, @Input(z.object({ ids: Ids, status: z.enum(['approved', 'rejected']) })) b: { ids: string[]; status: 'approved' | 'rejected' }) {
    return Many(b.ids, (id) => this.catalogue.decidePartnership(me, id, b.status))
  }

  /** A second supplier kept ready for a product. Nothing changes until someone switches. */
  @Put('products/:id/backup') @HttpCode(204) async backup(@Id() id: string, @Input(z.object({ offerId: z.union([z.uuid(), z.literal('')]) })) b: { offerId: string }) {
    await this.db.system(async (tx) => {
      if (!b.offerId) return void (await tx.rows(`DELETE FROM core.product_backups WHERE product_id = $1`, [id]))
      const p = await must(tx.row(`SELECT p.currency, p.billing, p.brand_mode, s.offer_id, s.supplier_org_id FROM core.products p JOIN core.current_sources s ON s.product_id = p.id WHERE p.id = $1`, [id]), 'Product')
      const o = await must(tx.row(`SELECT * FROM core.supplier_offers WHERE id = $1 AND status = 'approved'`, [b.offerId]), 'Offer')
      if (o.id === p.offer_id || o.supplier_org_id === p.supplier_org_id) throw new RuleError('Choose a different supplier from the one in use')
      if (o.currency !== p.currency || o.billing !== p.billing) throw new RuleError('The backup must use the same currency and billing period')
      if (p.brand_mode === 'supplier') throw new RuleError('This product is sold under the supplier’s name, so its supplier cannot be swapped')
      if (!o.white_label_allowed) throw new RuleError('This supplier has not allowed sales under another name')
      await tx.rows(`INSERT INTO core.product_backups VALUES ($1, $2) ON CONFLICT (product_id) DO UPDATE SET offer_id = excluded.offer_id`, [id, o.id])
    })
  }

  @Get('overdue') overdue() { return overdueItems(this.db, this.clock.now()).then((items) => ({ items })) }
}

export interface Overdue { key: string; what: string; title: string; path: string; due: Date }
/** Everything that has waited longer than its target, the longest first. */
export async function overdueItems(db: Db, now: Date): Promise<Overdue[]> {
  return db.system(async (tx) => {
    const days = await setting(tx, 'response_target_days')
    const rows = await tx.rows(`
      SELECT 'account:' || o.id AS key, 'Account to review' AS what, o.name AS title, '/desk/approvals' AS path, o.created_at + $1 * interval '1 day' AS due FROM core.organizations o WHERE o.kind = 'partner' AND o.status = 'pending'
      UNION ALL SELECT 'partnership:' || p.id, 'Partner application', o.name || ' for ' || pr.name, '/desk/approvals', p.applied_at + $1 * interval '1 day' FROM core.partnerships p JOIN core.organizations o ON o.id = p.partner_org_id JOIN core.products pr ON pr.id = p.product_id WHERE p.status = 'applied'
      UNION ALL SELECT 'lead:' || l.id, 'Lead to decide', l.company_name || ' (' || l.ref || ')', '/desk/leads', l.submitted_at + $1 * interval '1 day' FROM core.leads l WHERE l.status = 'submitted'
      UNION ALL SELECT 'ticket:' || t.id, 'Support request', t.ref || ' ' || t.subject, '/desk/support/' || t.id, t.due_at FROM core.tickets t WHERE t.status = 'open' AND t.due_at IS NOT NULL
      UNION ALL SELECT 'task:' || k.id, 'To do', k.title, '/desk', k.due_at FROM core.tasks k WHERE k.status = 'open' AND k.org_id IS NULL AND k.dedupe_key NOT LIKE 'overdue:%' AND k.dedupe_key NOT LIKE 'ticket:%'
      ORDER BY 5`, [days]) as Overdue[]
    return rows.filter((r) => r.due < now)
  })
}

/** Raises a to-do, once, for a decision that is late. Support requests and to-dos already have their own dates. */
export async function remindOverdue(db: Db, now: Date): Promise<void> {
  const late = (await overdueItems(db, now)).filter((i) => ['account', 'partnership'].includes(i.key.split(':')[0]!))
  await db.system(async (tx) => { for (const i of late) await openTask(tx, { key: `overdue:${i.key}`, kind: 'overdue_approval', title: `Overdue: ${i.what.toLowerCase()}, ${i.title}`, dueAt: addDays(now, 1) }) })
}
