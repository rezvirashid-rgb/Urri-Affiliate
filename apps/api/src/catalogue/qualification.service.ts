import { addDays } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { type Actor, Clock, Db, must, notify, recordEvent, requireActive, RuleError } from '../shared/core.ts'

export const COMMITMENT = 'I have passed the training for this product. I will describe it honestly, promise nothing it does not do, keep customer details private and follow the programme rules.'

/** Who may sell what: signed commitments, assigned training, exceptions, withdrawals and the reports on them. */
@Injectable()
export class QualificationService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  /** One line per product the person may apply to sell: where they stand and what comes next. */
  async path(me: Actor): Promise<unknown[]> {
    const now = this.clock.now()
    return this.db.system(async (tx) => {
      const products = await tx.rows(`SELECT p.id, p.name, p.slug, ps.status AS partnership FROM core.partnerships ps JOIN core.products p ON p.id = ps.product_id
        WHERE ps.partner_org_id = $1 AND p.status = 'published' ORDER BY p.name`, [me.orgId])
      const out = []
      for (const p of products) {
        const missing = await tx.rows(`SELECT id, title FROM core.missing_courses($1, $2, $3, $4)`, [me.userId, me.orgId, p.id, now])
        const { commitment } = (await tx.row(`SELECT core.missing_commitment($1, $2, $3, $4) AS commitment`, [me.userId, me.orgId, p.id, now]))!
        const step = p.partnership !== 'approved' ? 'apply' : missing.length ? 'learn' : commitment === 'yours' ? 'commit' : commitment === 'owner' ? 'owner' : 'sell'
        out.push({ ...p, missing, commitment, step })
      }
      return out
    })
  }

  async commit(me: Actor, productId: string, name: string): Promise<void> {
    const now = this.clock.now()
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      await must(tx.row(`SELECT 1 FROM core.partnerships WHERE product_id = $1 AND partner_org_id = $2 AND status = 'approved'`, [productId, me.orgId]), 'Approved product')
      if (await tx.row(`SELECT 1 FROM core.missing_courses($1, $2, $3, $4)`, [me.userId, me.orgId, productId, now])) throw new RuleError('Pass the training first, then sign')
      const signed = await tx.row(`INSERT INTO core.commitments (user_id, org_id, product_id, wording, signed_name, signed_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id`, [me.userId, me.orgId, productId, COMMITMENT, name, now])
      if (!signed) throw new RuleError('You have already signed for this product')
      await recordEvent(tx, me, { type: 'commitment.signed', subject: ['product', productId], partnerOrgId: me.orgId, summary: 'Seller commitment signed' })
    })
  }

  // Assigned training -------------------------------------------------------------
  async assign(me: Actor, courseId: string, userId: string, dueOn: string): Promise<void> {
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      await must(tx.row(`SELECT 1 FROM core.memberships WHERE org_id = $1 AND user_id = $2 AND status = 'active'`, [me.orgId, userId]), 'Team member')
      await this.assertLeads(tx, me, userId)
      const c = await must(tx.row(`SELECT title FROM core.courses WHERE id = $1 AND status = 'published'`, [courseId]), 'Course')
      await tx.rows(`INSERT INTO core.training_assignments (org_id, user_id, course_id, due_on, assigned_by, assigned_at) VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (org_id, user_id, course_id) DO UPDATE SET due_on = $4, assigned_by = $5, assigned_at = $6`, [me.orgId, userId, courseId, dueOn, me.userId, this.clock.now()])
      await notify(tx, { orgId: me.orgId, userId, title: `Training for you: "${c.title}", by ${dueOn}`, place: 'training', email: true })
    })
  }
  /** Owners and admins see everyone; a team leader sees their own team. */
  private async assertLeads(tx: Parameters<Parameters<Db['system']>[0]>[0], me: Actor, userId: string): Promise<void> {
    if (!(await tx.row(`SELECT 1 FROM core.memberships m WHERE m.org_id = $1 AND m.user_id = $2 AND (m.role IN ('owner', 'admin') OR (m.role = 'leader' AND core.member_sees($1, $2, $3)))`, [me.orgId, me.userId, userId]))) throw new RuleError('Only an owner, an admin or the team leader can assign training')
  }
  /** Assignments the person may see, late ones first, and who they may assign to. An assignment is done when the course is passed. */
  async assignments(me: Actor): Promise<{ list: unknown[]; team: unknown[] }> {
    const today = this.clock.now().toISOString().slice(0, 10)
    return this.db.system(async (tx) => ({
      list: await tx.rows(`SELECT * FROM (SELECT a.user_id, a.course_id, u.name AS person, c.title, a.due_on::text AS due_on, a.user_id = $2 AS mine, d.done, NOT d.done AND a.due_on < $3::date AS late
        FROM core.training_assignments a JOIN core.users u ON u.id = a.user_id JOIN core.courses c ON c.id = a.course_id AND c.status = 'published'
        JOIN core.memberships m ON m.org_id = a.org_id AND m.user_id = a.user_id AND m.status = 'active',
        LATERAL (SELECT EXISTS (SELECT 1 FROM core.course_results r WHERE r.course_id = a.course_id AND r.user_id = a.user_id AND r.passed AND NOT EXISTS (SELECT 1 FROM core.certificate_withdrawals w WHERE w.result_id = r.id)) AS done) d
        WHERE a.org_id = $1 AND core.member_sees($1, $2, a.user_id)) x ORDER BY late DESC, done, due_on`, [me.orgId, me.userId, today]),
      team: await tx.rows(`SELECT u.id, u.name FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE m.org_id = $1 AND m.status = 'active' AND EXISTS (SELECT 1 FROM core.memberships x
        WHERE x.org_id = $1 AND x.user_id = $2 AND (x.role IN ('owner', 'admin') OR (x.role = 'leader' AND core.member_sees($1, $2, m.user_id)))) ORDER BY u.name`, [me.orgId, me.userId]),
    }))
  }

  // Operator control --------------------------------------------------------------
  async overview(): Promise<unknown> {
    const now = this.clock.now()
    return this.db.system(async (tx) => ({
      // Qualified, about to expire, or stuck after three or more failed tries.
      people: await tx.rows(`SELECT r.user_id, r.course_id, u.name AS person, c.title, o.name AS partner, max(r.expires_at) FILTER (WHERE r.passed AND NOT EXISTS (SELECT 1 FROM core.certificate_withdrawals w WHERE w.result_id = r.id)) AS valid_until,
          bool_or(r.passed AND NOT EXISTS (SELECT 1 FROM core.certificate_withdrawals w WHERE w.result_id = r.id) AND (r.expires_at IS NULL OR r.expires_at > $1)) AS qualified, count(*) FILTER (WHERE NOT r.passed)::int AS failed,
          (array_agg(r.id ORDER BY r.taken_at DESC) FILTER (WHERE r.passed AND NOT EXISTS (SELECT 1 FROM core.certificate_withdrawals w WHERE w.result_id = r.id)))[1] AS result_id
        FROM core.course_results r JOIN core.users u ON u.id = r.user_id JOIN core.courses c ON c.id = r.course_id JOIN core.organizations o ON o.id = r.org_id
        GROUP BY r.user_id, r.course_id, u.name, c.title, o.name ORDER BY qualified, u.name LIMIT 500`, [now]),
      exceptions: await tx.rows(`SELECT e.id, u.name AS person, c.title, e.until, e.reason, g.name AS given_by FROM core.qualification_exceptions e JOIN core.users u ON u.id = e.user_id JOIN core.courses c ON c.id = e.course_id JOIN core.users g ON g.id = e.given_by WHERE e.until > $1 ORDER BY e.until`, [now]),
    }))
  }
  async allow(me: Actor, userId: string, courseId: string, days: number, reason: string): Promise<void> {
    const now = this.clock.now()
    await this.db.system(async (tx) => {
      await must(tx.row(`SELECT 1 FROM core.users WHERE id = $1`, [userId]), 'Person')
      await must(tx.row(`SELECT 1 FROM core.courses WHERE id = $1`, [courseId]), 'Course')
      await tx.rows(`INSERT INTO core.qualification_exceptions (user_id, course_id, until, reason, given_by, given_at) VALUES ($1, $2, $3, $4, $5, $6)`, [userId, courseId, addDays(now, days), reason, me.userId, now])
      await recordEvent(tx, me, { type: 'qualification.exception', subject: ['course', courseId], summary: 'Exception allowed', details: { userId, days, reason } })
    })
  }
  async withdraw(me: Actor, resultId: string, reason: string): Promise<void> {
    await this.db.system(async (tx) => {
      const r = await must(tx.row(`SELECT r.user_id, r.org_id, r.course_id, r.ref FROM core.course_results r WHERE r.id = $1 AND r.passed`, [resultId]), 'Certificate')
      if (!(await tx.row(`INSERT INTO core.certificate_withdrawals (result_id, reason, withdrawn_by, withdrawn_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING result_id`, [resultId, reason, me.userId, this.clock.now()]))) throw new RuleError('This certificate is already withdrawn')
      await notify(tx, { orgId: r.org_id, userId: r.user_id, title: `Certificate ${r.ref} was withdrawn: ${reason}`, place: 'training', email: true })
      await recordEvent(tx, me, { type: 'certificate.withdrawn', subject: ['course', r.course_id], partnerOrgId: r.org_id, summary: 'Certificate withdrawn', details: { ref: r.ref, reason } })
    })
  }
  /** Training beside sales for each product, and the questions people often get wrong. */
  async report(productId?: string): Promise<unknown> {
    return this.db.system(async (tx) => ({
      products: await tx.rows(`SELECT p.id, p.name,
          (SELECT count(DISTINCT r.user_id)::int FROM core.course_results r JOIN core.courses c ON c.id = r.course_id WHERE c.product_id = p.id AND r.passed AND NOT EXISTS (SELECT 1 FROM core.certificate_withdrawals w WHERE w.result_id = r.id)) AS certified,
          (SELECT count(*)::int FROM core.leads l WHERE l.product_id = p.id) AS leads,
          (SELECT count(*)::int FROM core.opportunities d WHERE d.product_id = p.id AND d.stage_type = 'won') AS won
        FROM core.products p WHERE p.status = 'published' AND ($1::uuid IS NULL OR p.id = $1) ORDER BY p.name`, [productId ?? null]),
      questions: await tx.rows(`SELECT c.title, c.questions -> m.q ->> 'prompt' AS question, count(*)::int AS wrong,
          (SELECT count(*)::int FROM core.course_results a WHERE a.course_id = c.id) AS tries
        FROM core.course_results r CROSS JOIN LATERAL unnest(r.missed) AS m(q) JOIN core.courses c ON c.id = r.course_id
        WHERE r.version = c.version AND ($1::uuid IS NULL OR c.product_id = $1) GROUP BY c.id, m.q ORDER BY wrong DESC LIMIT 20`, [productId ?? null]),
    }))
  }
  /** Anyone with the code can check a certificate. It shows no contact details. */
  async check(ref: string): Promise<unknown> {
    const now = this.clock.now()
    return this.db.system(async (tx) => must(tx.row(`SELECT r.ref, r.version, u.name AS person, c.title, o.name AS partner, r.taken_at, r.expires_at, NOT EXISTS (SELECT 1 FROM core.certificate_withdrawals w WHERE w.result_id = r.id) AND (r.expires_at IS NULL OR r.expires_at > $2) AS valid
      FROM core.course_results r JOIN core.users u ON u.id = r.user_id JOIN core.courses c ON c.id = r.course_id JOIN core.organizations o ON o.id = r.org_id WHERE r.ref = upper($1) AND r.passed`, [ref, now]), 'Certificate'))
  }
}
