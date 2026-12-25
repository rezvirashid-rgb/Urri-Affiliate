import type { Row, Tx } from '@app/db'
import { effective, addBusinessDays, addDays, canMoveLead, type CustomerKeys, customerKeys, domainKey, leadRisks, type LeadStatus, matchCustomer, protectionUntil, scoreLead, type Workflow } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { assertHidden } from '../catalogue/catalogue.service.ts'
import { money } from '../catalogue/policy.ts'
import { followToDeal } from '../conversations/follow.ts'
import { notify, type Actor, Clock, closeTask, Db, HOUSE, must, openTask, recordEvent, requireActive, RuleError, setting } from '../shared/core.ts'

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
  industry?: string; companySize?: string; origin?: string; expectedClose?: string; notes?: string; prospectId?: string; enquiryId?: string; channels?: Array<'email' | 'phone' | 'whatsapp'>
}
const keysOf = (r: Row): CustomerKeys => ({ nameKey: r.name_key, country: r.country, domain: r.domain, regNo: r.reg_no, email: r.email })

@Injectable()
export class LeadsService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  /** Returns the same answer whether or not the customer is already taken, so a partner learns nothing from it. */
  async register(actor: Actor, input: LeadInput): Promise<{ id: string; ref: string; status: 'submitted' }> {
    const { id, ref } = await this.add(actor, input, false)
    return { id, ref, status: 'submitted' }
  }
  /** Hands the follow-up to a colleague. Who registered it, and so who earns on it, does not change. */
  async reassign(me: Actor, leadId: string, userId: string): Promise<void> {
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      const manager = me.can?.includes('team')
      if (!manager && me.role !== 'leader') throw new RuleError('Only an owner, admin or team leader can hand a lead to someone else')
      const lead = await must(tx.row(`SELECT l.company_name, l.created_by, coalesce(l.handled_by, o.partner_user_id, l.created_by) AS holder, o.id AS deal_id FROM core.leads l LEFT JOIN core.opportunities o ON o.lead_id = l.id WHERE l.id = $1 AND l.partner_org_id = $2 FOR UPDATE OF l`, [leadId, me.orgId]), 'Lead')
      const to = await must(tx.row(`SELECT u.name, m.status, m.team_id, m.role, m.granted, m.removed, r.actions AS custom FROM core.memberships m JOIN core.users u ON u.id = m.user_id LEFT JOIN core.custom_roles r ON r.id = m.custom_role_id WHERE m.org_id = $1 AND m.user_id = $2`, [me.orgId, userId]), 'Team member')
      if (to.status !== 'active') throw new RuleError('This person is suspended and cannot take on leads')
      if (!effective('partner', to.role, to).includes('leads')) throw new RuleError("This person's role does not include leads")
      if (!manager) {
        const mine = await tx.rows(`SELECT m.user_id FROM core.memberships m WHERE m.org_id = $1 AND m.team_id IN (SELECT core.unit_tree(x.team_id) FROM core.memberships x WHERE x.org_id = $1 AND x.user_id = $2)`, [me.orgId, me.userId])
        const inside = (id: string | null) => mine.some((m) => m.user_id === id)
        if (!inside(userId) || !inside(lead.holder)) throw new RuleError('You can move leads between the people of your own team')
      }
      if (lead.holder === userId) throw new RuleError(`${to.name} already looks after this lead`)
      const before = await must(tx.row(`SELECT name FROM core.users WHERE id = $1`, [lead.holder]), 'Person')
      await tx.rows(`UPDATE core.leads SET handled_by = $2 WHERE id = $1`, [leadId, userId])
      if (lead.deal_id) await tx.rows(`UPDATE core.opportunities SET partner_user_id = $2 WHERE id = $1`, [lead.deal_id, userId])
      if (userId !== me.userId) await notify(tx, { orgId: me.orgId, userId, title: `${lead.company_name} was handed to you`, opportunityId: lead.deal_id, place: 'customers', email: true })
      await recordEvent(tx, me, { type: 'lead.reassigned', subject: ['lead', leadId], summary: 'Lead handed to a colleague', details: { before: before.name, after: to.name } })
    })
  }
  private async add(actor: Actor, input: LeadInput, direct: boolean): Promise<{ id: string; ref: string; level: string }> {
    const now = this.clock.now(), partnerId = direct ? HOUSE : actor.orgId
    return this.db.system(async (tx) => {
      await requireActive(tx, actor)
      const product = await must(tx.row(
        `SELECT p.*, c.regulated, pr.price_minor, pol.id AS policy_id, s.supplier_org_id, so.country AS supplier_country, ps.status AS partnership, coalesce(ps.agreement_version, (SELECT max(version) FROM core.agreements)) AS agreement_version
         FROM core.products p JOIN core.categories c ON c.id = p.category_id
         JOIN core.current_prices pr ON pr.product_id = p.id JOIN core.current_policies pol ON pol.product_id = p.id JOIN core.current_sources s ON s.product_id = p.id JOIN core.organizations so ON so.id = s.supplier_org_id
         LEFT JOIN core.partnerships ps ON ps.product_id = p.id AND ps.partner_org_id = $2 WHERE p.id = $1 AND p.status = 'published'`, [input.productId, partnerId]), 'Product')
      if (product.availability !== 'active') throw new RuleError('This product is not available for new referrals right now')
      if (!direct && product.partnership !== 'approved') throw new RuleError('You need approval to sell this product first')
      if (!direct && !(await tx.row(`SELECT 1 WHERE core.team_allows($1, $2, $3)`, [actor.orgId, actor.userId, product.id]))) throw new RuleError('Your team does not promote this product')
      if (!input.consent) throw new RuleError('Confirm that the customer agreed to be contacted')
      await entityFor(tx, input.country, product.currency)
      if (product.regulated && !(await tx.row(`SELECT 1 FROM core.category_countries WHERE category_id = $1 AND country = $2`, [product.category_id, input.country]))) throw new RuleError(`This product cannot be sold in ${input.country} yet`)

      if (product.countries.length && !product.countries.includes(input.country)) throw new RuleError(`This product is not sold in ${input.country}`)
      if (!direct && product.training_required && (await tx.row(`SELECT 1 FROM core.courses c WHERE c.product_id = $1 AND c.status = 'published' AND NOT EXISTS (SELECT 1 FROM core.certified x WHERE x.course_id = c.id AND x.org_id = $2 AND (x.expires_at IS NULL OR x.expires_at > $3))`, [product.id, actor.orgId, now]))) throw new RuleError('Finish the training for this product first')
      const prospect = input.prospectId ? await must(tx.row(`SELECT p.id, e.id AS enquiry_id FROM core.prospects p LEFT JOIN core.enquiries e ON e.prospect_id = p.id WHERE p.id = $1 AND p.partner_org_id = $2
        ORDER BY e.product_id = $3 DESC NULLS LAST, e.link_id IS NULL, e.created_at LIMIT 1`, [input.prospectId, actor.orgId, input.productId]), 'Customer') : undefined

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
      if (rivals.some((r) => r.partner_org_id === partnerId && exact(r))) throw new RuleError(direct ? 'Your team already has a deal with this customer for this product' : 'You have already registered this customer for this product')
      const others = rivals.filter((r) => r.partner_org_id !== partnerId)
      const risks = direct ? [] : await this.risks(tx, actor, input, product, keys, now)
      // Another partner's exclusive area or earlier referral is a question for the desk. The partner gets the usual answer.
      const claims = await this.claims(tx, partnerId, input, product, keys, now)
      const level = others.some(exact) ? 'exact' : others.length || claims.length ? 'similar' : 'none'
      const expected = input.expectedValue ? money(input.expectedValue, product.currency) : null
      const { score, reasons } = scoreLead({
        website: !!input.website, regNo: !!input.regNo, phone: !!input.contactPhone, companyMail: !!keys.domain && !!keys.email?.endsWith(`@${keys.domain}`), requirement: input.requirement, expectedMinor: expected, priceMinor: product.price_minor,
        buyInDays: input.expectedClose ? Math.round((new Date(input.expectedClose).getTime() - now.getTime()) / 86_400_000) : null, industryFits: !!input.industry && product.industries.some((i: string) => i.toLowerCase() === input.industry!.toLowerCase()),
      })

      const days = await setting(tx, 'lead_protection_days')
      const lead = await must(tx.row(
        `INSERT INTO core.leads (partner_org_id, created_by, product_id, customer_id, policy_id, agreement_version, company_name, country, website, reg_no, contact_name, contact_email, contact_phone, requirement,
           expected_value_minor, consent_confirmed, conflict_level, conflict_lead_ids, submitted_at, last_activity_at, protected_until,
           prospect_id, enquiry_id, industry, company_size, origin, expected_close, notes, score, score_reasons, risks)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, true, $16, $17, $18, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29) RETURNING id, ref`,
        [partnerId, actor.userId, product.id, customerId, product.policy_id, product.agreement_version, input.companyName, input.country, input.website ?? null, input.regNo ?? null, input.contactName, keys.email, input.contactPhone ?? null, input.requirement,
          expected, level, others.map((o) => o.id), now, addDays(now, days),
          prospect?.id ?? null, prospect?.enquiry_id ?? input.enquiryId ?? null, input.industry ?? null, input.companySize ?? null, input.origin ?? null, input.expectedClose ?? null, input.notes ?? null, score, reasons, [...claims, ...risks]]), 'Lead')
      if (input.enquiryId) { await tx.rows(`UPDATE core.enquiries SET partner_org_id = $2 WHERE id = $1`, [input.enquiryId, partnerId]); await closeTask(tx, `enquiry:${input.enquiryId}`) }
      if (prospect) await tx.rows(`UPDATE core.prospects SET status = 'registered' WHERE id = $1`, [prospect.id])
      // What the customer has said themselves is never overwritten by a partner.
      for (const channel of input.channels ?? (input.contactPhone ? ['email', 'phone'] : ['email'])) {
        await tx.rows(`INSERT INTO core.consents (customer_id, partner_org_id, channel, allowed, given_by, at) SELECT $1, $2, $3, true, 'partner', $4 WHERE NOT EXISTS (SELECT 1 FROM core.consents WHERE customer_id = $1 AND partner_org_id = $2 AND channel = $3 AND given_by = 'customer')`, [customerId, partnerId, channel, now])
      }
      await recordEvent(tx, actor, { type: 'lead.registered', subject: ['lead', lead.id], partnerOrgId: partnerId, supplierOrgId: product.supplier_org_id, summary: `Lead ${lead.ref} registered`, details: { conflict: level, with: others.map((o) => o.ref) } })
      // The desk needs no approval for its own customer.
      if (level === 'none') { if (!direct) await this.askDesk(tx, lead) }
      else await openTask(tx, { key: `conflict:${lead.id}`, kind: 'resolve_conflict', title: `Possible duplicate: ${lead.ref}`, leadId: lead.id, dueAt: addDays(now, 2) })
      return { id: lead.id, ref: lead.ref, level }
    })
  }
  /** A customer the desk sells to itself. A possible clash with a partner's customer waits in the list of leads instead. */
  async sellDirect(actor: Actor, input: LeadInput): Promise<{ leadId: string; dealId?: string; place: string }> {
    const lead = await this.add(actor, input, true)
    const { dealId } = lead.level === 'none' ? await this.decide(actor, lead.id, 'accepted') : {}
    return { leadId: lead.id, dealId, place: dealId ? `deals/${dealId}` : 'leads' }
  }

  private async claims(tx: Tx, partnerId: string, input: LeadInput, product: Row, keys: CustomerKeys, now: Date): Promise<string[]> {
    const exclusive = await tx.rows(`SELECT o.name FROM core.exclusivities e JOIN core.organizations o ON o.id = e.partner_org_id WHERE e.product_id = $1 AND e.partner_org_id <> $2 AND e.ends_at > $3 AND (e.country IS NULL OR e.country = $4) AND (e.industry IS NULL OR lower(e.industry) = lower($5))`,
      [product.id, partnerId, now, input.country, input.industry ?? ''])
    const touches = product.attribution === 'lead_owner' ? [] : await tx.rows(`SELECT e.ref, e.partner_org_id, o.name FROM core.enquiries e JOIN core.organizations o ON o.id = e.partner_org_id WHERE e.product_id = $1 AND (e.contact_email = $2 OR ($3::text IS NOT NULL AND e.contact_email LIKE '%@' || $3)) ORDER BY e.created_at`, [product.id, keys.email, keys.domain])
    const touch = product.attribution === 'first_touch' ? touches[0] : touches.at(-1)
    return [...exclusive.map((x) => `${x.name} has exclusivity here`), ...(touch && touch.partner_org_id !== partnerId ? [`${touch.name} brought the ${product.attribution === 'first_touch' ? 'first' : 'latest'} enquiry (${touch.ref})`] : [])]
  }
  private async risks(tx: Tx, actor: Actor, input: LeadInput, product: Row, keys: CustomerKeys, now: Date): Promise<string[]> {
    const r = await must(tx.row(
      `SELECT (SELECT array_agg(u.email) FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = $1) AS emails, (SELECT website FROM core.organizations WHERE id = $1) AS website,
        (SELECT count(*)::int FROM core.leads WHERE partner_org_id = $1 AND contact_phone = $2 AND contact_email <> $3) AS same_phone,
        (SELECT count(*)::int FROM core.leads WHERE partner_org_id = $1 AND status = 'rejected' AND decided_at > $4) AS rejected, (SELECT count(*)::int FROM core.leads WHERE partner_org_id = $1 AND submitted_at > $5) AS today`,
      [actor.orgId, input.contactPhone ?? '', keys.email, addDays(now, -90), addDays(now, -1)]), 'Partner')
    return leadRisks({ contactEmail: keys.email ?? '', contactPhone: input.contactPhone ?? null, partnerEmails: r.emails ?? [], partnerDomain: domainKey(r.website), samePhoneLeads: r.same_phone, rejectedLast90: r.rejected, leadsLast24h: r.today })
  }

  /** Puts a checked lead on the desk's list. */
  private async askDesk(tx: Tx, lead: Row): Promise<void> {
    const { country } = await must(tx.row(`SELECT country FROM core.organizations WHERE kind = 'platform'`), 'Platform')
    await openTask(tx, { key: `decide:${lead.id}`, kind: 'decide_lead', title: `Decide on ${lead.ref}`, leadId: lead.id, dueAt: addBusinessDays(this.clock.now(), await setting(tx, 'lead_decision_days'), country) })
  }

  /** The two leads turned out to be different customers. */
  async clearConflict(actor: Actor, leadId: string, internalNote: string): Promise<void> {
    await this.db.system(async (tx) => {
      const lead = await must(tx.row(`SELECT * FROM core.leads WHERE id = $1 FOR UPDATE`, [leadId]), 'Lead')
      if (lead.conflict_level === 'none') throw new RuleError('This lead has no open conflict')
      if (await this.liveDeal(tx, lead)) throw new RuleError('This customer already has a live deal for this product. Reject this lead, or close the other deal first.')
      await tx.rows(`UPDATE core.leads SET conflict_level = 'none', internal_note = $2 WHERE id = $1`, [leadId, internalNote])
      await closeTask(tx, `conflict:${leadId}`)
      await this.askDesk(tx, lead)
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
        if (await this.liveDeal(tx, lead)) throw new RuleError('This customer already has a live deal for this product')
      }
      await tx.rows(`UPDATE core.leads SET status = $2, partner_message = $3, internal_note = coalesce($4, internal_note), decided_at = $5 WHERE id = $1`, [leadId, decision, partnerMessage ?? null, internalNote ?? null, this.clock.now()])
      const answered = await tx.rows(`SELECT dedupe_key FROM core.tasks WHERE lead_id = $1 AND status = 'open' AND (kind = 'decide_lead' OR (kind = 'resolve_conflict' AND $2))`, [leadId, decision !== 'info_requested'])
      for (const t of answered) await closeTask(tx, t.dedupe_key)

      let dealId: string | undefined
      if (decision === 'accepted') {
        const p = await must(tx.row(`SELECT p.workflow, s.supplier_org_id FROM core.products p JOIN core.current_sources s ON s.product_id = p.id WHERE p.id = $1`, [lead.product_id]), 'Product')
        const first = (p.workflow as Workflow)[0]!
        const deal = await must(tx.row(
          `INSERT INTO core.opportunities (lead_id, product_id, customer_id, partner_org_id, supplier_org_id, workflow, stage_key, stage_type, partner_user_id, last_activity_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, ref`,
          [leadId, lead.product_id, lead.customer_id, lead.partner_org_id, p.supplier_org_id, JSON.stringify(p.workflow), first.key, first.type, lead.created_by, this.clock.now()]), 'Deal')
        dealId = deal.id
        // One level only: whoever brought this partner in may earn a part of the partner's own commission.
        const above = await tx.row(`SELECT o.lead_partner_id, o.override_bps FROM core.organizations o JOIN core.organizations l ON l.id = o.lead_partner_id AND l.status = 'active' JOIN core.products p ON p.id = $2 AND p.allow_sub_partners WHERE o.id = $1 AND o.override_bps > 0`, [lead.partner_org_id, lead.product_id])
        await tx.rows(`INSERT INTO core.opportunity_shares (opportunity_id, partner_org_id, role, share_bps) VALUES ($1, $2, 'Lead owner', $3)`, [deal.id, lead.partner_org_id, 10_000 - (above?.override_bps ?? 0)])
        if (above) await tx.rows(`INSERT INTO core.opportunity_shares (opportunity_id, partner_org_id, role, share_bps) VALUES ($1, $2, 'Lead partner', $3)`, [deal.id, above.lead_partner_id, above.override_bps])
        await followToDeal(tx, lead, deal.id)
        await this.touch(tx, leadId)
        await recordEvent(tx, actor, { type: 'deal.opened', subject: ['deal', deal.id], opportunityId: deal.id, partnerOrgId: lead.partner_org_id, supplierOrgId: p.supplier_org_id, visibleTo: ['partner'], summary: `Lead ${lead.ref} accepted, deal ${deal.ref} opened` })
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
