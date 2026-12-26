import type { Row, Tx } from '@app/db'
import { addDays, checkStageMove, screenText, type Share, type StageType, validateShares } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { assertHidden, hiddenNames } from '../catalogue/catalogue.service.ts'
import { readPolicy } from '../catalogue/policy.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { type Actor, Clock, Db, HOUSE, must, NotFound, notify, notifyDesk, openTask, recordEvent, requireActive, RuleError, toJson } from '../shared/core.ts'

@Injectable()
export class PipelineService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(LeadsService) private leads: LeadsService) {}

  /** A person may act on a deal only if their own views show it. */
  async authorize(actor: Actor, dealId: string): Promise<void> {
    if (actor.kind === 'platform') return
    const seen = await this.db.run({ as: actor.kind, orgId: actor.orgId, userId: actor.userId }, (tx) => tx.row(`SELECT id FROM ${actor.kind}_api.deals WHERE id = $1`, [dealId]))
    if (!seen) throw new NotFound('Deal')
  }

  private load(tx: Tx, dealId: string): Promise<Row> {
    return must(tx.row(`SELECT o.*, p.sales_control, p.brand_mode FROM core.opportunities o JOIN core.products p ON p.id = o.product_id WHERE o.id = $1 FOR UPDATE OF o`, [dealId]), 'Deal')
  }

  async moveStage(actor: Actor, dealId: string, toKey: string, evidence: Record<string, string>, exceptionReason?: string): Promise<void> {
    await this.authorize(actor, dealId)
    await this.db.system(async (tx) => {
      await requireActive(tx, actor)
      const deal = await this.load(tx, dealId)
      const move = checkStageMove({ workflow: deal.workflow, fromKey: deal.stage_key, toKey, actor: actor.kind, control: deal.sales_control, evidence, exceptionReason })
      if (!move.ok) throw new RuleError(move.error)
      if (move.stage.type === 'won') throw new RuleError('Create the order to mark this deal as won')
      await this.setStage(tx, actor, deal, move.stage, exceptionReason ? { ...evidence, exception: exceptionReason } : evidence)
      await this.leads.touch(tx, deal.lead_id)
    })
  }

  async setStage(tx: Tx, actor: Actor | 'system' | 'customer', deal: Row, stage: { key: string; label: string; type: StageType }, evidence: Record<string, string>): Promise<void> {
    const closed = stage.type === 'won' || stage.type === 'lost'
    await tx.rows(`UPDATE core.opportunities SET stage_key = $2, stage_type = $3, closed_at = $4 WHERE id = $1`, [deal.id, stage.key, stage.type, closed ? this.clock.now() : null])
    await recordEvent(tx, actor, { type: 'deal.stage_changed', subject: ['deal', deal.id], opportunityId: deal.id, partnerOrgId: deal.partner_org_id, supplierOrgId: deal.supplier_org_id, visibleTo: ['partner'], summary: `Moved to ${stage.label}`, details: { from: deal.stage_key, to: stage.key, toType: stage.type, evidence } })
    await this.askMilestones(tx, deal, stage.type)
  }

  /** Pay for a step before the sale is never automatic: the platform looks at the evidence first. */
  private async askMilestones(tx: Tx, deal: Row, reached: StageType): Promise<void> {
    if (reached === 'lost' || reached === 'open' || deal.partner_org_id === HOUSE) return
    const { components } = await must(tx.row(`SELECT cp.components FROM core.leads l JOIN core.commission_policies cp ON cp.id = l.policy_id WHERE l.id = $1`, [deal.lead_id]), 'Policy')
    for (const c of readPolicy(components).components) {
      if (c.kind !== 'milestone' || (c.stage === 'demo' && reached !== 'demo')) continue
      await openTask(tx, { key: `milestone:${deal.id}:${c.key}`, kind: 'confirm_milestone', title: `Confirm "${c.key}" for ${deal.ref}`, opportunityId: deal.id, dueAt: addDays(this.clock.now(), 3) })
    }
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
      await recordEvent(tx, actor, { type: 'deal.activity', subject: ['deal', dealId], opportunityId: dealId, partnerOrgId: deal.partner_org_id, supplierOrgId: deal.supplier_org_id, visibleTo: ['partner'], summary: `Logged: ${input.kind}` })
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

  /** Who looks after a deal inside each side. A partner picks one of its salespeople; the desk a sales lead and a technical contact. */
  async assign(actor: Actor, dealId: string, who: { ownerId?: string; technicalId?: string }): Promise<void> {
    await this.authorize(actor, dealId)
    await this.db.system(async (tx) => {
      const deal = await this.load(tx, dealId)
      if (actor.kind === 'partner' && deal.partner_org_id !== actor.orgId) throw new RuleError('Only the partner who brought this customer can assign it')
      for (const id of [who.ownerId, who.technicalId]) {
        if (!id) continue
        await must(tx.row(`SELECT 1 FROM core.memberships WHERE org_id = $1 AND user_id = $2`, [actor.orgId, id]), 'Team member')
        if (id !== actor.userId) await notify(tx, { orgId: actor.orgId, userId: id, title: `${deal.ref} was assigned to you`, opportunityId: dealId, email: true })
      }
      if (actor.kind === 'partner') await tx.rows(`UPDATE core.opportunities SET partner_user_id = $2 WHERE id = $1`, [dealId, who.ownerId ?? null])
      else await tx.rows(`UPDATE core.opportunities SET supplier_rep_id = $2, supplier_tech_id = $3 WHERE id = $1`, [dealId, who.ownerId ?? null, who.technicalId ?? null])
      await recordEvent(tx, actor, { type: 'deal.assigned', subject: ['deal', dealId], opportunityId: dealId, summary: 'Deal assigned', details: { ...who, side: actor.kind } })
    })
  }
}
