import { Inject, Injectable } from '@nestjs/common'
import { CatalogueService } from '../catalogue/catalogue.service.ts'
import { money } from '../catalogue/policy.ts'
import { type Actor, Clock, closeTask, Db, must, notifyDesk, openTask, recordEvent, RuleError, setting } from '../shared/core.ts'
import { PaymentsService } from './payments.service.ts'

type Kind = 'commission' | 'campaign' | 'refund'

/** Changes to what partners are paid, and large refunds, are made by one person and confirmed by another. */
@Injectable()
export class ApprovalsService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(CatalogueService) private catalogue: CatalogueService, @Inject(PaymentsService) private payments: PaymentsService) {}

  /** Makes the change at once, or holds it for a second person and says so. */
  async change(me: Actor, kind: Kind, subjectId: string | undefined, payload: Record<string, any>, summary: string): Promise<{ status?: 'needs_second' }> {
    const held = await this.db.system(async (tx) => {
      if (!(await setting(tx, 'second_person'))) return false
      if (kind === 'refund') {
        const inv = await must(tx.row(`SELECT currency, status, refunded_minor FROM core.invoices WHERE id = $1`, [subjectId]), 'Invoice')
        if (inv.status !== 'paid' && inv.status !== 'part_refunded') throw new RuleError('Only a paid invoice can be refunded')
        // Counted together with earlier refunds of the invoice, so it cannot be split to stay under the line.
        if (BigInt(payload.amountMinor) + (inv.refunded_minor as bigint) < money(String(await setting(tx, 'large_refund')), inv.currency)) return false
      }
      if (kind === 'campaign') {
        const now = subjectId ? await tx.row(`SELECT rate_bps FROM core.campaigns WHERE id = $1`, [subjectId]) : undefined
        if ((payload.rateBps ?? null) === (now?.rate_bps ?? null)) return false
      }
      if (await tx.row(`SELECT 1 FROM core.approvals WHERE status = 'pending' AND kind = $1 AND subject_id IS NOT DISTINCT FROM $2`, [kind, subjectId ?? null])) throw new RuleError('A change like this is already waiting for a second person')
      const a = await must(tx.row(`INSERT INTO core.approvals (kind, subject_id, payload, summary, requested_by, requested_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [kind, subjectId ?? null, JSON.stringify(payload), summary, me.userId, this.clock.now()]), 'Approval')
      await openTask(tx, { key: `approval:${a.id}`, kind: 'system', title: `Approve: ${summary}`, dueAt: this.clock.now() })
      await notifyDesk(tx, { title: `${me.userName} asks for a second person: ${summary}`, place: 'approvals', category: 'security' })
      await recordEvent(tx, me, { type: 'approval.requested', subject: ['organization', me.orgId], summary: `Asked for approval: ${summary}` })
      return true
    })
    if (held) return { status: 'needs_second' }
    await this.apply(me, kind, subjectId, payload)
    return {}
  }

  private async apply(me: Actor, kind: Kind, subjectId: string | undefined, p: Record<string, any>): Promise<void> {
    if (kind === 'commission') return this.catalogue.changeCommission(me, subjectId!, p.commission, p.overrideReason, p.from)
    if (kind === 'campaign') return void await this.catalogue.saveCampaign(me, { ...p, id: subjectId } as Parameters<CatalogueService['saveCampaign']>[1])
    return this.payments.refund(me, subjectId!, BigInt(p.amountMinor), p.reason)
  }

  async decide(me: Actor, id: string, approve: boolean): Promise<void> {
    const a = await this.db.system(async (tx) => {
      const found = await must(tx.row(`SELECT * FROM core.approvals WHERE id = $1 FOR UPDATE`, [id]), 'Request')
      if (found.status !== 'pending') throw new RuleError('This request has already been decided')
      if (approve && found.requested_by === me.userId) throw new RuleError('A second person has to approve this')
      // Claimed here, so two people pressing at once cannot make the change twice.
      await tx.rows(`UPDATE core.approvals SET status = $2, decided_by = $3, decided_at = $4 WHERE id = $1`, [id, approve ? 'approved' : 'declined', me.userId, this.clock.now()])
      return found
    })
    if (approve) {
      try { await this.apply(me, a.kind, a.subject_id ?? undefined, a.payload) }
      catch (e) {
        await this.db.system((tx) => tx.rows(`UPDATE core.approvals SET status = 'pending', decided_by = NULL, decided_at = NULL WHERE id = $1`, [id]))
        throw e
      }
    }
    await this.db.system(async (tx) => {
      await closeTask(tx, `approval:${id}`)
      await recordEvent(tx, me, { type: approve ? 'approval.approved' : 'approval.declined', subject: ['organization', me.orgId], summary: `${approve ? 'Approved' : 'Declined'}: ${a.summary}` })
    })
  }
}
