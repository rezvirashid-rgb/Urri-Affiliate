import type { Row, Tx } from '@app/db'
import { checkStageMove, screenText, type Share, type StageType, validateShares } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { assertHidden, hiddenNames } from '../catalogue/catalogue.service.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { type Actor, Clock, Db, must, NotFound, recordEvent, requireActive, RuleError, toJson } from '../shared/core.ts'

@Injectable()
export class PipelineService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(LeadsService) private leads: LeadsService) {}

  /** A person may act on a deal only if their own views show it. */
  async authorize(actor: Actor, dealId: string): Promise<void> {
    if (actor.kind === 'platform') return
    const seen = await this.db.run({ as: actor.kind, orgId: actor.orgId }, (tx) => tx.row(`SELECT id FROM ${actor.kind}_api.deals WHERE id = $1`, [dealId]))
    if (!seen) throw new NotFound('Deal')
  }

  private load(tx: Tx, dealId: string): Promise<Row> {
    return must(tx.row(`SELECT o.*, p.sales_control, p.brand_mode FROM core.opportunities o JOIN core.products p ON p.id = o.product_id WHERE o.id = $1 FOR UPDATE OF o`, [dealId]), 'Deal')
  }

  async moveStage(actor: Actor, dealId: string, toKey: string, evidence: Record<string, string>): Promise<void> {
    await this.authorize(actor, dealId)
    await this.db.system(async (tx) => {
      await requireActive(tx, actor)
      const deal = await this.load(tx, dealId)
      const move = checkStageMove({ workflow: deal.workflow, fromKey: deal.stage_key, toKey, actor: actor.kind, control: deal.sales_control, evidence })
      if (!move.ok) throw new RuleError(move.error)
      if (move.stage.type === 'won') throw new RuleError('Create the order to mark this deal as won')
      await this.setStage(tx, actor, deal, move.stage, evidence)
      await this.leads.touch(tx, deal.lead_id)
    })
  }

  async setStage(tx: Tx, actor: Actor | 'system', deal: Row, stage: { key: string; label: string; type: StageType }, evidence: Record<string, string>): Promise<void> {
    const closed = stage.type === 'won' || stage.type === 'lost'
    await tx.rows(`UPDATE core.opportunities SET stage_key = $2, stage_type = $3, closed_at = $4 WHERE id = $1`, [deal.id, stage.key, stage.type, closed ? this.clock.now() : null])
    await recordEvent(tx, actor, { type: 'deal.stage_changed', subject: ['deal', deal.id], opportunityId: deal.id, partnerOrgId: deal.partner_org_id, supplierOrgId: deal.supplier_org_id, visibleTo: ['partner', 'supplier'], summary: `Moved to ${stage.label}`, details: { from: deal.stage_key, to: stage.key, evidence } })
  }

  async addActivity(actor: Actor, dealId: string, input: { kind: string; summary: string; nextStep?: string; occurredAt?: string }): Promise<void> {
    await this.authorize(actor, dealId)
    await this.db.system(async (tx) => {
      await requireActive(tx, actor)
      const deal = await this.load(tx, dealId)
      const at = input.occurredAt ? new Date(input.occurredAt) : this.clock.now()
      if (at.getTime() > this.clock.now().getTime() + 60_000) throw new RuleError('An activity cannot be in the future')
      await tx.rows(`INSERT INTO core.activities (opportunity_id, user_id, org_id, kind, summary, next_step, occurred_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [dealId, actor.userId, actor.orgId, input.kind, input.summary, input.nextStep ?? null, at])
      await this.leads.touch(tx, deal.lead_id)
      // Others see that contact happened. The wording stays with its author and the platform.
      await recordEvent(tx, actor, { type: 'deal.activity', subject: ['deal', dealId], opportunityId: dealId, partnerOrgId: deal.partner_org_id, supplierOrgId: deal.supplier_org_id, visibleTo: ['partner', 'supplier'], summary: `Logged: ${input.kind}` })
    })
  }

  async sendMessage(actor: Actor, dealId: string, body: string): Promise<{ status: 'delivered' | 'held' }> {
    await this.authorize(actor, dealId)
    return this.db.system(async (tx) => {
      await requireActive(tx, actor)
      const deal = await this.load(tx, dealId)
      if (actor.kind === 'platform') await assertHidden(tx, deal.product_id, [body])
      const findings = actor.kind === 'platform' ? [] : screenText(body, { supplierIdentifiers: await hiddenNames(tx, deal.product_id) })
      const status = findings.length ? 'held' : 'delivered'
      const m = await must(tx.row(`INSERT INTO core.messages (opportunity_id, user_id, org_id, sender_kind, body, status, findings) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [dealId, actor.userId, actor.orgId, actor.kind, body, status, toJson(findings)]), 'Message')
      // A held message must not announce itself to the other side, so its event is platform-only.
      await recordEvent(tx, actor, { type: `message.${status}`, subject: ['message', m.id], opportunityId: dealId, partnerOrgId: deal.partner_org_id, supplierOrgId: deal.supplier_org_id, visibleTo: [], summary: status === 'held' ? 'Message held for review' : 'Message sent', details: { findings } })
      return { status }
    })
  }

  async reviewMessage(actor: Actor, messageId: string, decision: 'release' | 'block', editedBody?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const m = await must(tx.row(`SELECT m.*, o.product_id FROM core.messages m JOIN core.opportunities o ON o.id = m.opportunity_id WHERE m.id = $1 FOR UPDATE OF m`, [messageId]), 'Message')
      if (m.status !== 'held') throw new RuleError('This message has already been reviewed')
      // Even a coordinator cannot release text that names a hidden company.
      if (decision === 'release') await assertHidden(tx, m.product_id, [editedBody ?? m.body])
      await tx.rows(`UPDATE core.messages SET status = $2, released_body = $3, decided_by = $4 WHERE id = $1`, [messageId, decision === 'release' ? 'delivered' : 'blocked', decision === 'release' ? (editedBody ?? null) : null, actor.userId])
      await recordEvent(tx, actor, { type: decision === 'release' ? 'message.released' : 'message.blocked', subject: ['message', messageId], opportunityId: m.opportunity_id, summary: decision === 'release' ? 'Held message released' : 'Held message blocked', details: { edited: !!editedBody } })
    })
  }

  /** Records who contributed. Fixed once the deal is won. */
  async setShares(actor: Actor, dealId: string, shares: Share[], reason: string): Promise<void> {
    const errors = validateShares(shares)
    if (errors.length) throw new RuleError(errors.join('; '))
    await this.db.system(async (tx) => {
      const deal = await this.load(tx, dealId)
      if (deal.closed_at) throw new RuleError('The split is fixed once a deal is closed')
      const partners = await tx.rows(`SELECT id FROM core.organizations WHERE id = ANY ($1) AND kind = 'partner' AND status = 'active'`, [shares.map((s) => s.partnerOrgId)])
      if (partners.length !== shares.length) throw new RuleError('Every share must go to an active sales partner')
      const before = await tx.rows(`DELETE FROM core.opportunity_shares WHERE opportunity_id = $1 RETURNING partner_org_id, share_bps, role`, [dealId])
      for (const s of shares) await tx.rows(`INSERT INTO core.opportunity_shares (opportunity_id, partner_org_id, role, share_bps) VALUES ($1, $2, $3, $4)`, [dealId, s.partnerOrgId, s.role, s.shareBps])
      await recordEvent(tx, actor, { type: 'deal.split_changed', subject: ['deal', dealId], opportunityId: dealId, partnerOrgId: deal.partner_org_id, visibleTo: ['partner'], summary: 'Commission split updated', details: { before, after: shares, reason } })
    })
  }

  /** Suppliers may see customer contact details, and every look is recorded. */
  async revealContact(actor: Actor, dealId: string): Promise<Row> {
    const contact = await must(this.db.run({ as: 'supplier', orgId: actor.orgId }, (tx) => tx.row(`SELECT * FROM supplier_api.deal_contacts WHERE opportunity_id = $1`, [dealId])), 'Deal')
    await this.db.system(async (tx) => {
      await requireActive(tx, actor)
      await recordEvent(tx, actor, { type: 'customer.contact_viewed', subject: ['deal', dealId], opportunityId: dealId, supplierOrgId: actor.orgId, summary: 'Supplier viewed customer contact details' })
    })
    return contact
  }
}
