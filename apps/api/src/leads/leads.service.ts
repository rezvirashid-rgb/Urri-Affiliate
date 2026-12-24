import type { Row, Tx } from '@app/db'
import { addBusinessDays, addDays, canMoveLead, type CustomerKeys, customerKeys, type LeadStatus, matchCustomer, protectionUntil, type Workflow } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { assertHidden } from '../catalogue/catalogue.service.ts'
import { money } from '../catalogue/policy.ts'
import { type Actor, Clock, closeTask, Db, must, openTask, recordEvent, requireActive, RuleError, setting } from '../shared/core.ts'

/** The entity that sells to this country. The order, its invoices and its payouts all belong to it. */
export async function entityFor(tx: Tx, country: string, currency: string): Promise<Row> {
  const entity = await must(tx.row(
    `SELECT * FROM core.legal_entities WHERE $1 = ANY (countries) OR (countries IS NULL AND NOT EXISTS (SELECT 1 FROM core.legal_entities x WHERE $1 = ANY (x.countries))) LIMIT 1`, [country]), 'Legal entity')
  if (!entity.currencies.includes(currency)) throw new RuleError(`This product is priced in ${currency}, which is not available to customers in ${country} yet`)
  return entity
}

export interface LeadInput {
  productId: string; companyName: string; country: string; website?: string; regNo?: string
  contactName: string; contactEmail: string; contactPhone?: string; requirement: string; expectedValue?: string; consent: boolean
}
const keysOf = (r: Row): CustomerKeys => ({ nameKey: r.name_key, country: r.country, domain: r.domain, regNo: r.reg_no, email: r.email })

@Injectable()
export class LeadsService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  /** Returns the same answer whether or not the customer is already taken, so a partner learns nothing from it. */
  async register(actor: Actor, input: LeadInput): Promise<{ id: string; ref: string; status: 'submitted' }> {
    const now = this.clock.now()
    return this.db.system(async (tx) => {
      await requireActive(tx, actor)
      const product = await must(tx.row(
        `SELECT p.*, c.regulated, pol.id AS policy_id, s.supplier_org_id, so.country AS supplier_country, ps.status AS partnership, ps.agreement_version
         FROM core.products p JOIN core.categories c ON c.id = p.category_id
         JOIN core.current_policies pol ON pol.product_id = p.id JOIN core.current_sources s ON s.product_id = p.id JOIN core.organizations so ON so.id = s.supplier_org_id
         LEFT JOIN core.partnerships ps ON ps.product_id = p.id AND ps.partner_org_id = $2 WHERE p.id = $1 AND p.status = 'published'`, [input.productId, actor.orgId]), 'Product')
      if (product.partnership !== 'approved') throw new RuleError('You need approval to sell this product first')
      if (!input.consent) throw new RuleError('Confirm that the customer agreed to be contacted')
      await entityFor(tx, input.country, product.currency)
      if (product.regulated && !(await tx.row(`SELECT 1 FROM core.category_countries WHERE category_id = $1 AND country = $2`, [product.category_id, input.country]))) throw new RuleError(`This product cannot be sold in ${input.country} yet`)

      // One registration at a time, so two partners submitting together are still compared with each other.
      await tx.rows(`SELECT pg_advisory_xact_lock(hashtext('lead-registration'))`)
      const keys = customerKeys({ name: input.companyName, country: input.country, website: input.website, regNo: input.regNo, email: input.contactEmail })
      const candidates = await tx.rows(`SELECT * FROM core.customers WHERE country = $1 OR domain = $2 OR email = $3`, [input.country, keys.domain, keys.email])
      const matches = candidates.map((c) => ({ id: c.id as string, level: matchCustomer(keys, keysOf(c)) })).filter((m) => m.level !== 'none')
      const same = matches.find((m) => m.level === 'exact')
      const customerId: string = same?.id ?? (await must(tx.row(
        `INSERT INTO core.customers (name, name_key, country, domain, reg_no, email) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [input.companyName, keys.nameKey, keys.country, keys.domain, keys.regNo, keys.email]), 'Customer')).id

      const rivals = matches.length ? await tx.rows(
        `SELECT l.id, l.partner_org_id, l.customer_id, l.ref FROM core.leads l LEFT JOIN core.opportunities o ON o.lead_id = l.id
         WHERE l.product_id = $1 AND l.customer_id = ANY ($2) AND l.status IN ('submitted', 'info_requested', 'accepted') AND (l.protected_until > $3 OR o.stage_type = 'won')
           AND coalesce(o.stage_type, 'open') <> 'lost'`, [input.productId, matches.map((m) => m.id), now]) : []
      const exact = (r: Row) => matches.some((m) => m.level === 'exact' && m.id === r.customer_id)
      if (rivals.some((r) => r.partner_org_id === actor.orgId && exact(r))) throw new RuleError('You have already registered this customer for this product')
      const others = rivals.filter((r) => r.partner_org_id !== actor.orgId)
      const level = others.some(exact) ? 'exact' : others.length ? 'similar' : 'none'

      const days = await setting(tx, 'lead_protection_days')
      const lead = await must(tx.row(
        `INSERT INTO core.leads (partner_org_id, created_by, product_id, customer_id, policy_id, agreement_version, company_name, country, website, reg_no, contact_name, contact_email, contact_phone, requirement,
           expected_value_minor, consent_confirmed, conflict_level, conflict_lead_ids, submitted_at, last_activity_at, protected_until)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, true, $16, $17, $18, $18, $19) RETURNING id, ref`,
        [actor.orgId, actor.userId, product.id, customerId, product.policy_id, product.agreement_version, input.companyName, input.country, input.website ?? null, input.regNo ?? null, input.contactName, keys.email, input.contactPhone ?? null, input.requirement,
          input.expectedValue ? money(input.expectedValue, product.currency) : null, level, others.map((o) => o.id), now, addDays(now, days)]), 'Lead')
      await recordEvent(tx, actor, { type: 'lead.registered', subject: ['lead', lead.id], partnerOrgId: actor.orgId, supplierOrgId: product.supplier_org_id, summary: `Lead ${lead.ref} registered`, details: { conflict: level, with: others.map((o) => o.ref) } })
      if (level === 'none') await this.askSupplier(tx, lead, product.supplier_org_id, product.supplier_country, now)
      else await openTask(tx, { key: `conflict:${lead.id}`, kind: 'resolve_conflict', title: `Possible duplicate: ${lead.ref}`, leadId: lead.id, dueAt: addDays(now, 2) })
      return { id: lead.id, ref: lead.ref, status: 'submitted' as const }
    })
  }

  private async askSupplier(tx: Tx, lead: Row, supplierOrgId: string, country: string, now: Date): Promise<void> {
    await openTask(tx, { key: `supplier-response:${lead.id}`, kind: 'supplier_response', title: `Can you serve ${lead.ref}?`, orgId: supplierOrgId, leadId: lead.id, dueAt: addBusinessDays(now, await setting(tx, 'supplier_response_days'), country) })
  }

  async supplierRespond(actor: Actor, leadId: string, canServe: boolean, note?: string): Promise<void> {
    await must(this.db.run({ as: 'supplier', orgId: actor.orgId }, (tx) => tx.row(`SELECT id FROM supplier_api.leads WHERE id = $1`, [leadId])), 'Lead')
    if (!canServe && !note) throw new RuleError('Tell us why you cannot serve this customer')
    await this.db.system(async (tx) => {
      await requireActive(tx, actor)
      await tx.rows(`UPDATE core.leads SET supplier_response = $2, supplier_note = $3 WHERE id = $1`, [leadId, canServe ? 'can_serve' : 'cannot_serve', note ?? null])
      await closeTask(tx, `supplier-response:${leadId}`)
      await openTask(tx, { key: `decide:${leadId}`, kind: 'decide_lead', title: canServe ? 'Lead ready to accept' : 'Supplier cannot serve this lead', leadId, dueAt: addDays(this.clock.now(), 1) })
      await recordEvent(tx, actor, { type: 'lead.supplier_responded', subject: ['lead', leadId], supplierOrgId: actor.orgId, visibleTo: ['supplier'], summary: canServe ? 'Supplier can serve the customer' : 'Supplier cannot serve the customer', details: { note } })
    })
  }

  /** The two leads turned out to be different customers. */
  async clearConflict(actor: Actor, leadId: string, internalNote: string): Promise<void> {
    await this.db.system(async (tx) => {
      const lead = await must(tx.row(`SELECT l.*, s.supplier_org_id, o.country AS supplier_country FROM core.leads l JOIN core.current_sources s ON s.product_id = l.product_id JOIN core.organizations o ON o.id = s.supplier_org_id WHERE l.id = $1 FOR UPDATE OF l`, [leadId]), 'Lead')
      if (lead.conflict_level === 'none') throw new RuleError('This lead has no open conflict')
      if (await this.liveDeal(tx, lead)) throw new RuleError('This customer already has a live deal for this product. Reject this lead, or close the other deal first.')
      await tx.rows(`UPDATE core.leads SET conflict_level = 'none', internal_note = $2 WHERE id = $1`, [leadId, internalNote])
      await closeTask(tx, `conflict:${leadId}`)
      await this.askSupplier(tx, lead, lead.supplier_org_id, lead.supplier_country, this.clock.now())
      await recordEvent(tx, actor, { type: 'lead.conflict_cleared', subject: ['lead', leadId], partnerOrgId: lead.partner_org_id, summary: 'Duplicate check cleared', details: { internalNote, was: lead.conflict_level } })
    })
  }

  private liveDeal(tx: Tx, lead: Row): Promise<Row | undefined> {
    return tx.row(`SELECT o.id FROM core.opportunities o WHERE o.product_id = $1 AND o.customer_id = $2 AND o.stage_type <> 'lost' AND o.lead_id <> $3`, [lead.product_id, lead.customer_id, lead.id])
  }

  async decide(actor: Actor, leadId: string, decision: 'accepted' | 'rejected' | 'info_requested', partnerMessage?: string, internalNote?: string): Promise<{ dealId?: string }> {
    return this.db.system(async (tx) => {
      const lead = await must(tx.row(`SELECT * FROM core.leads WHERE id = $1 FOR UPDATE`, [leadId]), 'Lead')
      if (!canMoveLead(lead.status as LeadStatus, decision)) throw new RuleError(`This lead is already ${lead.status.replace('_', ' ')}`)
      if (decision !== 'accepted' && !partnerMessage) throw new RuleError('Write a message to the partner explaining this')
      await assertHidden(tx, lead.product_id, [partnerMessage])
      if (decision === 'accepted') {
        if (lead.conflict_level !== 'none') throw new RuleError('Resolve the possible duplicate first')
        if (lead.supplier_response === 'cannot_serve') throw new RuleError('The supplier cannot serve this customer. Reject the lead or replace the supplier.')
        if (await this.liveDeal(tx, lead)) throw new RuleError('This customer already has a live deal for this product')
      }
      await tx.rows(`UPDATE core.leads SET status = $2, partner_message = $3, internal_note = coalesce($4, internal_note), decided_at = $5 WHERE id = $1`, [leadId, decision, partnerMessage ?? null, internalNote ?? null, this.clock.now()])
      if (decision !== 'info_requested') for (const k of ['conflict', 'supplier-response', 'decide']) await closeTask(tx, `${k}:${leadId}`)

      let dealId: string | undefined
      if (decision === 'accepted') {
        const p = await must(tx.row(`SELECT p.workflow, s.supplier_org_id FROM core.products p JOIN core.current_sources s ON s.product_id = p.id WHERE p.id = $1`, [lead.product_id]), 'Product')
        const first = (p.workflow as Workflow)[0]!
        const deal = await must(tx.row(
          `INSERT INTO core.opportunities (lead_id, product_id, customer_id, partner_org_id, supplier_org_id, workflow, stage_key, stage_type) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, ref`,
          [leadId, lead.product_id, lead.customer_id, lead.partner_org_id, p.supplier_org_id, JSON.stringify(p.workflow), first.key, first.type]), 'Deal')
        dealId = deal.id
        await tx.rows(`INSERT INTO core.opportunity_shares (opportunity_id, partner_org_id, role, share_bps) VALUES ($1, $2, 'Lead owner', 10000)`, [deal.id, lead.partner_org_id])
        await this.touch(tx, leadId)
        await recordEvent(tx, actor, { type: 'deal.opened', subject: ['deal', deal.id], opportunityId: deal.id, partnerOrgId: lead.partner_org_id, supplierOrgId: p.supplier_org_id, visibleTo: ['partner', 'supplier'], summary: `Lead ${lead.ref} accepted, deal ${deal.ref} opened` })
      } else {
        await recordEvent(tx, actor, { type: `lead.${decision}`, subject: ['lead', leadId], partnerOrgId: lead.partner_org_id, summary: decision === 'rejected' ? `Lead ${lead.ref} rejected` : `More information requested for ${lead.ref}`, details: { partnerMessage, internalNote } })
      }
      return { dealId }
    })
  }

  async addInfo(actor: Actor, leadId: string, requirement: string): Promise<void> {
    await this.db.system(async (tx) => {
      const lead = await must(tx.row(`SELECT * FROM core.leads WHERE id = $1 AND partner_org_id = $2 FOR UPDATE`, [leadId, actor.orgId]), 'Lead')
      if (lead.status !== 'info_requested') throw new RuleError('No information was requested for this lead')
      await tx.rows(`UPDATE core.leads SET status = 'submitted', requirement = $2, partner_message = NULL WHERE id = $1`, [leadId, requirement])
      await openTask(tx, { key: `info:${leadId}:${this.clock.now().getTime()}`, kind: 'decide_lead', title: `Partner answered on ${lead.ref}`, leadId, dueAt: addDays(this.clock.now(), 1) })
      await recordEvent(tx, actor, { type: 'lead.info_added', subject: ['lead', leadId], partnerOrgId: actor.orgId, summary: `Information added to ${lead.ref}`, details: { before: lead.requirement } })
    })
  }

  /** Real work on a deal extends the partner's protection. */
  async touch(tx: Tx, leadId: string): Promise<void> {
    const now = this.clock.now()
    const lead = await must(tx.row(`SELECT submitted_at FROM core.leads WHERE id = $1 FOR UPDATE`, [leadId]), 'Lead')
    const until = protectionUntil({ submittedAt: lead.submitted_at, lastActivityAt: now, days: await setting(tx, 'lead_protection_days'), maxDays: await setting(tx, 'lead_protection_max_days') })
    await tx.rows(`UPDATE core.leads SET last_activity_at = $2, protected_until = greatest(protected_until, $3) WHERE id = $1`, [leadId, now, until])
    const deal = await tx.row(`UPDATE core.opportunities SET last_activity_at = $2 WHERE lead_id = $1 RETURNING id`, [leadId, now])
    if (deal) await tx.rows(`UPDATE core.tasks SET status = 'done', done_at = now() WHERE status = 'open' AND dedupe_key LIKE 'stale:' || $1 || ':%'`, [deal.id])
  }
}
