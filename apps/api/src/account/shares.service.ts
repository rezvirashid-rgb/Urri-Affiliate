import type { Tx } from '@app/db'
import { effective, formatMoney, parseMoney } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { IdentityService } from '../identity/identity.service.ts'
import { type Actor, Clock, Db, must, notify, recordEvent, requireActive, RuleError, toJson } from '../shared/core.ts'

export interface NewRule {
  userId?: string; forLeader?: boolean; kind: 'percent' | 'fixed' | 'tiered'; shareBps?: number; amount?: string; currency?: string; startsOn: string
  basis?: 'wins' | 'revenue'; tier1From?: string; tier1Bps?: number; tier2From?: string; tier2Bps?: number
}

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
      const { kind } = input, forLeader = !!input.forLeader
      if (forLeader && (kind !== 'percent' || input.userId)) throw new RuleError('A team leader incentive is one percentage for all leaders')
      if (kind !== 'fixed' && input.shareBps === undefined) throw new RuleError('Enter the percentage')
      if (kind === 'fixed' && (!input.amount || !input.currency)) throw new RuleError('Enter the amount and its currency')
      const amount = kind === 'fixed' ? parseMoney(input.amount!, input.currency!) : null
      if (amount !== null && amount <= 0n) throw new RuleError('The amount must be above zero')
      const tiers = kind === 'tiered' ? this.tiers(input) : null
      await this.withinWhole(tx, me, { forLeader, userId: input.userId ?? null, highest: kind === 'fixed' ? 0 : Math.max(input.shareBps!, ...(tiers ?? []).map((t) => t.bps)) })
      const currency = kind === 'fixed' || (kind === 'tiered' && input.basis === 'revenue') ? input.currency : null
      const { id } = await must(tx.row(`INSERT INTO core.member_rules (org_id, user_id, kind, share_bps, amount_minor, currency, starts_on, created_by, created_at, for_leader, basis, tiers) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [me.orgId, input.userId ?? null, kind, kind === 'fixed' ? null : input.shareBps, amount, currency, input.startsOn, me.userId, this.clock.now(), forLeader, kind === 'tiered' ? input.basis : null, tiers && toJson(tiers)]), 'Rule')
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
      if (approve) await this.withinWhole(tx, me, { forLeader: rule.for_leader, userId: rule.user_id, highest: rule.kind === 'fixed' ? 0 : Math.max(rule.share_bps, ...((rule.tiers ?? []) as Array<{ bps: number }>).map((t) => t.bps)) })
      const done = await tx.row(`UPDATE core.member_rules SET status = $2, decided_by = $3, decided_at = $4 WHERE id = $1 AND status = 'waiting' RETURNING user_id`, [id, approve ? 'approved' : 'declined', me.userId, now])
      if (!done) throw new RuleError('This change has already been decided')
      if (approve) {
        const told = done.user_id ? [done.user_id as string] : (await tx.rows(`SELECT user_id FROM core.memberships WHERE org_id = $1 AND role IN ('member', 'leader') AND status = 'active'`, [me.orgId])).map((r) => r.user_id as string)
        for (const u of told) await notify(tx, { orgId: me.orgId, userId: u, category: 'earnings', place: 'shares', title: 'Your share of commissions has new terms', email: true })
      }
      await recordEvent(tx, me, { type: `member_rule.${approve ? 'approved' : 'declined'}`, subject: ['member_rule', id], summary: `Member share rule ${approve ? 'approved' : 'declined'}` })
    })
  }

  async setExitRule(me: Actor, keepPending: boolean): Promise<void> {
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      await this.organization(tx, me)
      await tx.rows(`INSERT INTO core.exit_rules (org_id, keep_pending, set_by, set_at) VALUES ($1, $2, $3, $4)`, [me.orgId, keepPending, me.userId, this.clock.now()])
      await recordEvent(tx, me, { type: 'member_rule.exit', subject: ['organization', me.orgId], summary: 'Rule for members who leave changed', details: { keepPending } })
      for (const r of await tx.rows(`SELECT user_id FROM core.memberships WHERE org_id = $1 AND role IN ('member', 'leader') AND status = 'active'`, [me.orgId]))
        await notify(tx, { orgId: me.orgId, userId: r.user_id, category: 'earnings', place: 'shares', title: 'The rule for members who leave has changed', email: true })
    })
  }

  /** Records a payment the organization made itself. No more than is owed can be recorded. */
  async pay(me: Actor, input: { userId: string; amount: string; currency: string; paidOn: string; reference: string }): Promise<void> {
    const amount = parseMoney(input.amount, input.currency)
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      if (amount <= 0n) throw new RuleError('The amount must be above zero')
      if (input.paidOn > this.today()) throw new RuleError('The payment date cannot be in the future')
      // One payment at a time for an organization, so two people cannot record the same money twice.
      await tx.rows(`SELECT 1 FROM core.organizations WHERE id = $1 FOR UPDATE`, [me.orgId])
      const owed = (await must(tx.row(`SELECT
          coalesce((SELECT sum(s.amount_minor) FROM core.member_shares s JOIN core.payables y ON y.id = s.payable_id WHERE s.org_id = $1 AND s.user_id = $2 AND s.currency = $3 AND y.status IN ('payable', 'processing', 'paid', 'clawed_back')), 0)
          - coalesce((SELECT sum(amount_minor) FROM core.member_payments WHERE org_id = $1 AND user_id = $2 AND currency = $3), 0) AS owed`, [me.orgId, input.userId, input.currency]), 'Balance')).owed
      if (amount > BigInt(owed)) throw new RuleError(BigInt(owed) > 0n ? `You owe ${formatMoney(BigInt(owed), input.currency)} at most` : 'Nothing is owed to this person in this currency yet')
      const { id } = await must(tx.row(`INSERT INTO core.member_payments (org_id, user_id, currency, amount_minor, paid_on, reference, recorded_by, recorded_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [me.orgId, input.userId, input.currency, amount, input.paidOn, input.reference, me.userId, this.clock.now()]), 'Payment')
      if (await tx.row(`SELECT 1 FROM core.memberships WHERE org_id = $1 AND user_id = $2`, [me.orgId, input.userId]))
        await notify(tx, { orgId: me.orgId, userId: input.userId, category: 'earnings', place: 'shares', title: `${formatMoney(amount, input.currency)} recorded as paid to you (${input.reference})`, email: true })
      await recordEvent(tx, me, { type: 'member_payment.recorded', subject: ['member_payment', id], summary: 'Payment to a member recorded', details: { userId: input.userId, amount, currency: input.currency } })
    })
  }

  today(): string { return this.clock.now().toISOString().slice(0, 10) }

  private async organization(tx: Tx, me: Actor): Promise<void> {
    const org = await must(tx.row(`SELECT account_type FROM core.organizations WHERE id = $1`, [me.orgId]), 'Organization')
    if (org.account_type === 'individual') throw new RuleError('A personal account has no members to share with')
  }
  private tiers(input: NewRule): Array<{ from: bigint; bps: number }> {
    if (!input.basis) throw new RuleError('Choose what the levels count')
    if (input.basis === 'revenue' && !input.currency) throw new RuleError('Enter the currency of the levels')
    const levels = ([[input.tier1From, input.tier1Bps], [input.tier2From, input.tier2Bps]] as const).filter(([from, bps]) => from !== undefined || bps !== undefined).map(([from, bps]) => {
      if (from === undefined || bps === undefined) throw new RuleError('Each level needs both a starting point and a percentage')
      if (input.basis === 'wins' && !/^[1-9]\d{0,5}$/.test(from)) throw new RuleError('Enter the number of wins as a whole number')
      return { from: input.basis === 'wins' ? BigInt(from) : parseMoney(from, input.currency!), bps }
    })
    if (!levels.length) throw new RuleError('Add at least one level')
    if (levels.some((t, i) => t.from <= (i ? levels[i - 1]!.from : 0n))) throw new RuleError('Each level must start higher than the one before')
    return levels
  }
  /** The highest member share and the leader incentive together cannot exceed the commission. */
  private async withinWhole(tx: Tx, me: Actor, next: { forLeader: boolean; userId: string | null; highest: number }): Promise<void> {
    const current = await tx.rows(`SELECT DISTINCT ON (for_leader, user_id) for_leader, user_id, kind, share_bps, tiers FROM core.member_rules WHERE org_id = $1 AND status = 'approved' ORDER BY for_leader, user_id, starts_on DESC, decided_at DESC`, [me.orgId])
    const others = current.filter((r) => r.for_leader !== next.forLeader || (!next.forLeader && r.user_id !== next.userId))
    const highest = (leader: boolean) => Math.max(0, ...(next.forLeader === leader ? [next.highest] : []), ...others.filter((r) => r.for_leader === leader && r.kind !== 'fixed').map((r) => Math.max(r.share_bps as number, ...((r.tiers ?? []) as Array<{ bps: number }>).map((t) => t.bps))))
    if (highest(false) + highest(true) > 10_000) throw new RuleError('The member share and the leader incentive together cannot be more than 100%')
  }
  /** The other people who may approve. */
  private async others(tx: Tx, me: Actor): Promise<string[]> {
    const people = await tx.rows(`SELECT m.user_id, m.role, m.granted, m.removed, r.actions AS custom FROM core.memberships m LEFT JOIN core.custom_roles r ON r.id = m.custom_role_id WHERE m.org_id = $1 AND m.user_id <> $2 AND m.status = 'active'`, [me.orgId, me.userId])
    return people.filter((p) => effective('partner', p.role, p).includes('approve')).map((p) => p.user_id as string)
  }
}
