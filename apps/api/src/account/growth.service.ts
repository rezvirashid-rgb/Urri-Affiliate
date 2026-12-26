import type { Tx } from '@app/db'
import { Inject, Injectable } from '@nestjs/common'
import { type Actor, Clock, Db, must, notify, notifyDesk, recordEvent, requireActive, RuleError } from '../shared/core.ts'

export interface IncentiveInput { name: string; metric: 'referrals' | 'wins'; target: number; reward: string; startsOn: string; endsOn: string }
const inCharge = (me: Actor) => me.role === 'owner' || me.role === 'admin'

/** Incentives inside an organization, moving between organizations, and notices about tracking outages. */
@Injectable()
export class GrowthService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  // Incentives
  /** Owners and admins see everyone's progress. Anyone else sees their own. */
  incentives(me: Actor) {
    return this.db.system(async (tx) => ({
      manages: inCharge(me),
      incentives: await tx.rows(`SELECT i.id, i.name, i.metric, i.target, i.reward, i.starts_on, i.ends_on, i.stopped_at,
        (SELECT json_agg(p ORDER BY p.done DESC, p.name) FROM (SELECT u.id, u.name, (CASE i.metric
            WHEN 'referrals' THEN (SELECT count(*) FROM core.leads l WHERE l.partner_org_id = i.org_id AND l.created_by = u.id AND l.status = 'accepted' AND l.submitted_at::date BETWEEN i.starts_on AND i.ends_on)
            ELSE (SELECT count(*) FROM core.leads l JOIN core.opportunities d ON d.lead_id = l.id WHERE l.partner_org_id = i.org_id AND l.created_by = u.id AND d.stage_type = 'won' AND d.closed_at::date BETWEEN i.starts_on AND i.ends_on) END)::int AS done
          FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = i.org_id AND m.status = 'active' AND ($2::uuid IS NULL OR u.id = $2)) p) AS people
        FROM core.incentives i WHERE i.org_id = $1 ORDER BY i.ends_on DESC, i.created_at DESC`, [me.orgId, inCharge(me) ? null : me.userId]),
    }))
  }
  async addIncentive(me: Actor, i: IncentiveInput): Promise<void> {
    if (!inCharge(me)) throw new RuleError('Only an owner or admin sets incentives')
    if (i.endsOn < i.startsOn) throw new RuleError('It cannot end before it starts')
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      await this.organizationOnly(tx, me.orgId)
      await tx.rows(`INSERT INTO core.incentives (org_id, name, metric, target, reward, starts_on, ends_on, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [me.orgId, i.name, i.metric, i.target, i.reward, i.startsOn, i.endsOn, me.userId])
      await notify(tx, { orgId: me.orgId, category: 'team', place: 'team/incentives', title: `New incentive: ${i.name}` })
      await recordEvent(tx, me, { type: 'incentive.added', subject: ['organization', me.orgId], summary: `Incentive added: ${i.name}` })
    })
  }
  async stopIncentive(me: Actor, id: string): Promise<void> {
    if (!inCharge(me)) throw new RuleError('Only an owner or admin sets incentives')
    await this.db.system(async (tx) => {
      await must(tx.row(`UPDATE core.incentives SET stopped_at = $3, ends_on = least(ends_on, greatest(starts_on, $3::date)) WHERE id = $1 AND org_id = $2 AND stopped_at IS NULL RETURNING id`, [id, me.orgId, this.clock.now()]), 'Incentive')
      await recordEvent(tx, me, { type: 'incentive.stopped', subject: ['organization', me.orgId], summary: 'Incentive stopped' })
    })
  }

  // Moving to another organization. The member asks, the new organization accepts, and the platform decides.
  private async organizationOnly(tx: Tx, orgId: string): Promise<void> {
    const o = await must(tx.row(`SELECT account_type FROM core.organizations WHERE id = $1`, [orgId]), 'Organization')
    if (o.account_type === 'individual') throw new RuleError('This is for organizations, not personal accounts')
  }
  /** What the organization has released to this person and not yet recorded as paid. */
  private async owed(tx: Tx, orgId: string, userId: string): Promise<boolean> {
    return !!(await tx.row(`SELECT 1 FROM (
        SELECT s.currency, s.amount_minor AS amount FROM core.member_shares s JOIN core.payables y ON y.id = s.payable_id WHERE s.org_id = $1 AND s.user_id = $2 AND y.status IN ('payable', 'processing', 'paid', 'clawed_back')
        UNION ALL SELECT currency, -amount_minor FROM core.member_payments WHERE org_id = $1 AND user_id = $2) x GROUP BY currency HAVING sum(amount) > 0 LIMIT 1`, [orgId, userId]))
  }
  async transfers(me: Actor) {
    return this.db.system(async (tx) => ({
      mine: await tx.rows(`SELECT t.id, t.reason, t.status, t.note, t.asked_at, o.name AS to_name FROM core.transfer_requests t JOIN core.organizations o ON o.id = t.to_org WHERE t.user_id = $1 ORDER BY t.asked_at DESC`, [me.userId]),
      arriving: inCharge(me) ? await tx.rows(`SELECT t.id, t.reason, u.name AS user_name, o.name AS from_name FROM core.transfer_requests t JOIN core.users u ON u.id = t.user_id JOIN core.organizations o ON o.id = t.from_org WHERE t.to_org = $1 AND t.status = 'asked' ORDER BY t.asked_at`, [me.orgId]) : [],
    }))
  }
  async askTransfer(me: Actor, code: string, reason: string): Promise<void> {
    await this.db.system(async (tx) => {
      await this.organizationOnly(tx, me.orgId)
      const to = await tx.row(`SELECT o.id FROM core.referral_codes c JOIN core.organizations o ON o.id = c.org_id WHERE c.code = upper($1) AND c.user_id IS NULL AND o.kind = 'partner' AND o.account_type = 'organization' AND o.status = 'active'`, [code.trim()])
      if (!to || to.id === me.orgId) throw new RuleError('Enter the organization code of the organization you want to join')
      if (await tx.row(`SELECT 1 FROM core.transfer_requests WHERE user_id = $1 AND status IN ('asked', 'accepted')`, [me.userId])) throw new RuleError('You already have a request waiting')
      await tx.rows(`INSERT INTO core.transfer_requests (user_id, from_org, to_org, reason, asked_at) VALUES ($1, $2, $3, $4, $5)`, [me.userId, me.orgId, to.id, reason, this.clock.now()])
      await notify(tx, { orgId: to.id, action: 'team', category: 'team', place: 'team', title: `${me.userName} asks to move to your organization`, email: true })
      await recordEvent(tx, me, { type: 'transfer.asked', subject: ['user', me.userId], summary: 'Transfer asked' })
    })
  }
  async withdrawTransfer(me: Actor, id: string): Promise<void> {
    await this.db.system((tx) => must(tx.row(`UPDATE core.transfer_requests SET status = 'withdrawn', decided_at = $3 WHERE id = $1 AND user_id = $2 AND status IN ('asked', 'accepted') RETURNING id`, [id, me.userId, this.clock.now()]), 'Request'))
  }
  async answerTransfer(me: Actor, id: string, accept: boolean): Promise<void> {
    if (!inCharge(me)) throw new RuleError('Only an owner or admin can accept someone')
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      const t = await must(tx.row(`UPDATE core.transfer_requests SET status = $3, accepted_by = $4 WHERE id = $1 AND to_org = $2 AND status = 'asked' RETURNING user_id, from_org`, [id, me.orgId, accept ? 'accepted' : 'declined', me.userId]), 'Request')
      if (accept) await notifyDesk(tx, { title: 'A member waits for approval to move organization', place: 'approvals' })
      else await notify(tx, { orgId: t.from_org, userId: t.user_id, category: 'team', title: `${me.orgName} did not accept your request to move` })
    })
  }
  waitingTransfers() {
    return this.db.system((tx) => tx.rows(`SELECT t.id, t.reason, u.name AS user_name, u.email, a.name AS from_name, b.name AS to_name FROM core.transfer_requests t JOIN core.users u ON u.id = t.user_id
      JOIN core.organizations a ON a.id = t.from_org JOIN core.organizations b ON b.id = t.to_org WHERE t.status = 'accepted' ORDER BY t.asked_at`))
  }
  /** Approving moves the person. Referrals and money already recorded stay with the organization they came from. */
  async decideTransfer(me: Actor, id: string, approve: boolean, note?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const t = await must(tx.row(`SELECT t.*, u.name FROM core.transfer_requests t JOIN core.users u ON u.id = t.user_id WHERE t.id = $1 AND t.status = 'accepted' FOR UPDATE OF t`, [id]), 'Request')
      if (approve) {
        const team = await tx.rows(`SELECT user_id, role, status FROM core.memberships WHERE org_id = $1 FOR UPDATE`, [t.from_org])
        const person = team.find((m) => m.user_id === t.user_id)
        if (!person) throw new RuleError('This person has already left the organization. Decline the request and invite them instead.')
        if (person.role === 'owner' && team.filter((m) => m.role === 'owner' && m.status === 'active').length === 1) throw new RuleError('This person is the only owner. Another owner is needed first.')
        if (await this.owed(tx, t.from_org, t.user_id)) throw new RuleError('The organization still owes this person money. It has to be paid and recorded first.')
        await tx.rows(`DELETE FROM core.sessions WHERE user_id = $1 AND org_id = $2`, [t.user_id, t.from_org])
        await tx.rows(`UPDATE core.api_keys SET revoked_at = now() WHERE org_id = $1 AND user_id = $2 AND revoked_at IS NULL`, [t.from_org, t.user_id])
        await tx.rows(`UPDATE core.teams SET leader_id = NULL WHERE org_id = $1 AND leader_id = $2`, [t.from_org, t.user_id])
        await tx.rows(`DELETE FROM core.memberships WHERE org_id = $1 AND user_id = $2`, [t.from_org, t.user_id])
        await tx.rows(`INSERT INTO core.memberships (user_id, org_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING`, [t.user_id, t.to_org])
      }
      await tx.rows(`UPDATE core.transfer_requests SET status = $2, note = $3, decided_by = $4, decided_at = $5 WHERE id = $1`, [id, approve ? 'moved' : 'declined', note ?? null, me.userId, this.clock.now()])
      for (const orgId of [t.from_org, t.to_org]) await notify(tx, { orgId, action: 'team', category: 'team', place: 'team', title: approve ? `${t.name} has moved organization` : `The request of ${t.name} to move was declined`, email: true })
      await recordEvent(tx, me, { type: approve ? 'transfer.moved' : 'transfer.declined', subject: ['user', t.user_id], summary: approve ? 'Member moved to another organization' : 'Transfer declined', details: { from: t.from_org, to: t.to_org, note } })
    })
  }

  // Tracking outages
  incidents() { return this.db.system((tx) => tx.rows(`SELECT id, message, started_at, resolved_at FROM core.incidents ORDER BY started_at DESC LIMIT 20`)) }
  /** Open ones, and those resolved in the last week, so a partner can check the affected dates. */
  recentIncidents() { return this.db.system((tx) => tx.rows(`SELECT id, message, started_at, resolved_at FROM core.incidents WHERE resolved_at IS NULL OR resolved_at > $1::timestamptz - interval '7 days' ORDER BY started_at DESC`, [this.clock.now()])) }
  async reportIncident(me: Actor, message: string, startedOn: string): Promise<void> {
    if (startedOn > this.clock.now().toISOString().slice(0, 10)) throw new RuleError('The start cannot be in the future')
    await this.db.system(async (tx) => {
      await tx.rows(`INSERT INTO core.incidents (message, started_at, created_by) VALUES ($1, $2, $3)`, [message, startedOn, me.userId])
      for (const o of await tx.rows(`SELECT id FROM core.organizations WHERE kind = 'partner' AND status = 'active' AND id <> core.house()`)) await notify(tx, { orgId: o.id, category: 'referrals', title: `Referral tracking problem: ${message}`, email: true })
      await recordEvent(tx, me, { type: 'incident.reported', subject: ['organization', me.orgId], summary: 'Tracking incident reported' })
    })
  }
  async resolveIncident(me: Actor, id: string): Promise<void> {
    await this.db.system(async (tx) => {
      await must(tx.row(`UPDATE core.incidents SET resolved_at = greatest($2::timestamptz, started_at) WHERE id = $1 AND resolved_at IS NULL RETURNING id`, [id, this.clock.now()]), 'Open incident')
      await recordEvent(tx, me, { type: 'incident.resolved', subject: ['organization', me.orgId], summary: 'Tracking incident resolved' })
    })
  }
}
