import type { Tx } from '@app/db'
import { parseMoney } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { IdentityService } from '../identity/identity.service.ts'
import { type Actor, Clock, Db, must, notify, recordEvent, requireActive, RuleError } from '../shared/core.ts'

export interface NewRule { userId?: string; kind: 'percent' | 'fixed'; shareBps?: number; amount?: string; currency?: string; startsOn: string }

/** An organization's own terms for its people. Kept apart from what the platform pays the organization. */
@Injectable()
export class SharesService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(IdentityService) private identity: IdentityService) {}

  async propose(me: Actor, input: NewRule): Promise<void> {
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      await this.organization(tx, me)
      if (input.startsOn < this.today()) throw new RuleError('Choose today or a later day. A rule cannot change what has already happened.')
      if (input.userId) await must(tx.row(`SELECT 1 FROM core.memberships WHERE org_id = $1 AND user_id = $2`, [me.orgId, input.userId]), 'Person')
      const percent = input.kind === 'percent'
      if (percent && input.shareBps === undefined) throw new RuleError('Enter the percentage')
      if (!percent && (!input.amount || !input.currency)) throw new RuleError('Enter the amount and its currency')
      const amount = percent ? null : parseMoney(input.amount!, input.currency!)
      if (amount !== null && amount <= 0n) throw new RuleError('The amount must be above zero')
      const { id } = await must(tx.row(`INSERT INTO core.member_rules (org_id, user_id, kind, share_bps, amount_minor, currency, starts_on, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [me.orgId, input.userId ?? null, input.kind, percent ? input.shareBps : null, amount, percent ? null : input.currency, input.startsOn, me.userId, this.clock.now()]), 'Rule')
      for (const u of await this.others(tx, me)) await notify(tx, { orgId: me.orgId, userId: u, category: 'earnings', place: 'shares', title: `${me.userName} proposed a change to member shares. It needs your approval.`, email: true })
      await recordEvent(tx, me, { type: 'member_rule.proposed', subject: ['member_rule', id], summary: 'Member share rule proposed', details: { ...input } })
    })
  }

  /** A second owner or admin decides. Where there is none, the person who proposed it confirms with their password. */
  async decide(me: Actor, id: string, approve: boolean, password?: string): Promise<void> {
    const rule = await must(this.db.system((tx) => tx.row(`SELECT * FROM core.member_rules WHERE id = $1 AND org_id = $2`, [id, me.orgId])), 'Rule')
    if (approve && rule.created_by === me.userId) {
      if ((await this.db.system((tx) => this.others(tx, me))).length) throw new RuleError('Another owner or admin must approve a change you proposed')
      if (!password) throw new RuleError('Enter your password to approve your own change')
      await this.identity.confirmPassword(me.userId, password)
    }
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      const now = this.clock.now()
      const done = await tx.row(`UPDATE core.member_rules SET status = $2, decided_by = $3, decided_at = $4 WHERE id = $1 AND status = 'waiting' RETURNING user_id`, [id, approve ? 'approved' : 'declined', me.userId, now])
      if (!done) throw new RuleError('This change has already been decided')
      if (approve) {
        const told = done.user_id ? [done.user_id as string] : (await tx.rows(`SELECT user_id FROM core.memberships WHERE org_id = $1 AND role IN ('member', 'leader') AND status = 'active'`, [me.orgId])).map((r) => r.user_id as string)
        for (const u of told) await notify(tx, { orgId: me.orgId, userId: u, category: 'earnings', place: 'shares', title: 'Your share of commissions has new terms', email: true })
      }
      await recordEvent(tx, me, { type: `member_rule.${approve ? 'approved' : 'declined'}`, subject: ['member_rule', id], summary: `Member share rule ${approve ? 'approved' : 'declined'}` })
    })
  }

  today(): string { return this.clock.now().toISOString().slice(0, 10) }

  private async organization(tx: Tx, me: Actor): Promise<void> {
    const org = await must(tx.row(`SELECT account_type FROM core.organizations WHERE id = $1`, [me.orgId]), 'Organization')
    if (org.account_type === 'individual') throw new RuleError('A personal account has no members to share with')
  }
  /** The other people who may approve. */
  private async others(tx: Tx, me: Actor): Promise<string[]> {
    return (await tx.rows(`SELECT user_id FROM core.memberships WHERE org_id = $1 AND user_id <> $2 AND role IN ('owner', 'admin') AND status = 'active'`, [me.orgId, me.userId])).map((r) => r.user_id as string)
  }
}
