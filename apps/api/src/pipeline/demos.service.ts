import type { Row, Tx } from '@app/db'
import { addDays, meetingName, STAGE_TYPES, type Workflow } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { assertHidden } from '../catalogue/catalogue.service.ts'
import { mailMeeting } from '../booking/meeting.ts'
import { MEETING } from '../booking/booking.service.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { type Actor, Clock, closeTask, Db, HOUSE, must, notify, notifyDesk, openTask, recordEvent, requireActive, RuleError } from '../shared/core.ts'
import { PipelineService } from './pipeline.service.ts'

export interface DemoRequest { mode: 'online' | 'in_person'; attendees: string; focus: string; preferredTimes?: string; slotId?: string }
export interface DemoPlan { startsAt: string; minutes: number; meetingLink?: string; place?: string; presenterId?: string }
export interface DemoResult { attended: string; outcome: string; questions?: string; nextStep?: string; recordingLink?: string }

const name = (m: Row, first = false) => `${first ? meetingName(m.kind) : meetingName(m.kind).toLowerCase()} ${m.ref}`

/** From a request to feedback. On products under your own brand the desk's words and links never name the supplier. */
@Injectable()
export class DemosService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(PipelineService) private pipeline: PipelineService, @Inject(LeadsService) private leads: LeadsService) {}

  // Availability ----------------------------------------------------------------
  async addSlot(me: Actor, s: { offerId: string; startsAt: string; minutes: number; mode: string; place?: string }): Promise<void> {
    if (new Date(s.startsAt) <= this.clock.now()) throw new RuleError('Choose a time in the future')
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      await must(tx.row(`SELECT 1 FROM core.supplier_offers WHERE id = $1 AND status = 'approved'`, [s.offerId]), 'Product')
      await tx.rows(`INSERT INTO core.demo_slots (offer_id, starts_at, minutes, mode, place) VALUES ($1, $2, $3, $4, $5)`, [s.offerId, s.startsAt, s.minutes, s.mode, s.place ?? null])
    })
  }
  async cancelSlot(id: string): Promise<void> {
    await this.db.system(async (tx) => {
      if (await tx.row(`SELECT 1 FROM core.demos WHERE slot_id = $1 AND status IN ('requested', 'scheduled', 'confirmed')`, [id])) throw new RuleError('A customer has booked this time. Cancel or move the demo first.')
      await must(tx.row(`UPDATE core.demo_slots SET cancelled = true WHERE id = $1 RETURNING id`, [id]), 'Time')
    })
  }

  // One demo --------------------------------------------------------------------
  async request(me: Actor, dealId: string, r: DemoRequest): Promise<{ id: string }> {
    await this.pipeline.authorize(me, dealId)
    const now = this.clock.now()
    return this.db.system(async (tx) => {
      await requireActive(tx, me)
      const d = await must(tx.row(`SELECT o.*, p.brand_mode, l.contact_email FROM core.opportunities o JOIN core.products p ON p.id = o.product_id JOIN core.leads l ON l.id = o.lead_id WHERE o.id = $1 FOR UPDATE OF o`, [dealId]), 'Deal')
      if (d.stage_type === 'won' || d.stage_type === 'lost') throw new RuleError('This deal is already closed')
      if (!r.slotId && !r.preferredTimes) throw new RuleError('Choose a free time or suggest some')
      let slot: Row | undefined
      if (r.slotId) {
        slot = await must(tx.row(`SELECT s.* FROM core.demo_slots s JOIN core.current_sources c ON c.offer_id = s.offer_id WHERE s.id = $1 AND c.product_id = $2 AND NOT s.cancelled AND s.starts_at > $3 FOR UPDATE OF s`, [r.slotId, d.product_id, now]), 'Time')
        if (await tx.row(`SELECT 1 FROM core.demos WHERE slot_id = $1 AND status <> 'cancelled'`, [r.slotId])) throw new RuleError('Someone just took this time. Choose another one.')
      }
      const m = await must(tx.row(
        `INSERT INTO core.demos (opportunity_id, slot_id, requested_by, mode, attendees, focus, preferred_times, status, starts_at, minutes, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id, ref`,
        [dealId, slot?.id ?? null, me.userId, slot?.mode ?? r.mode, r.attendees, r.focus, r.preferredTimes ?? null, slot ? 'scheduled' : 'requested', slot?.starts_at ?? null, slot?.minutes ?? null, now]), 'Demo')
      await openTask(tx, { key: `demo:${m.id}`, kind: 'arrange_demo', title: slot ? `Confirm demo ${m.ref}` : `Set a time for demo ${m.ref}`, opportunityId: dealId, dueAt: addDays(now, 2) })
      await this.leads.touch(tx, d.lead_id)
      await recordEvent(tx, me, { type: 'demo.requested', subject: ['demo', m.id], opportunityId: dealId, partnerOrgId: d.partner_org_id, supplierOrgId: d.supplier_org_id, visibleTo: ['partner'], summary: `Demo ${m.ref} requested` })
      return { id: m.id }
    })
  }

  /** The desk sets or moves the time. */
  async schedule(me: Actor, demoId: string, p: DemoPlan): Promise<void> {
    if (new Date(p.startsAt) <= this.clock.now()) throw new RuleError('Choose a time in the future')
    await this.change(me, demoId, ['requested', 'scheduled', 'confirmed'], async (tx, m) => {
      if (me.kind === 'partner') throw new RuleError('Our team sets the time')
      if (p.presenterId) await must(tx.row(`SELECT 1 FROM core.memberships WHERE user_id = $1 AND org_id = $2`, [p.presenterId, me.orgId]), 'Presenter')
      await assertHidden(tx, m.product_id, [p.place, p.meetingLink])
      // Whoever sets the time holds it, unless someone else is named. Otherwise the time would still look free.
      const presenter = p.presenterId ?? m.presenter_id ?? me.userId
      await tx.rows(`SELECT pg_advisory_xact_lock(hashtext('booking'))`)
      const other = await tx.row(`SELECT ref FROM core.demos WHERE presenter_id = $1 AND id <> $2 AND busy && tstzrange($3::timestamptz, $3::timestamptz + $4 * interval '1 minute')`, [presenter, demoId, p.startsAt, p.minutes])
      if (other) throw new RuleError(`This presenter already has ${other.ref} at that time`)
      const base = process.env.MEETING_BASE_URL
      const link = p.meetingLink ?? m.meeting_link ?? (m.mode === 'online' && base ? `${base.replace(/\/$/, '')}/${m.id}` : null)
      await tx.rows(`UPDATE core.demos SET status = 'scheduled', starts_at = $2, minutes = $3, meeting_link = $4, place = coalesce($5, place), presenter_id = $6, sequence = sequence + 1, slot_id = CASE WHEN starts_at IS DISTINCT FROM $2 THEN NULL ELSE slot_id END, reminded_at = NULL WHERE id = $1`,
        [demoId, p.startsAt, p.minutes, link, p.place ?? null, presenter])
      await openTask(tx, { key: `demo-confirm:${demoId}:${new Date(p.startsAt).getTime()}`, kind: 'arrange_demo', title: `Confirm ${name(m)} with the customer`, opportunityId: m.opportunity_id, dueAt: addDays(this.clock.now(), 1) })
      await closeTask(tx, `demo:${demoId}`)
      return { type: 'demo.scheduled', summary: `${name(m, true)} scheduled` }
    })
  }

  /** Confirms with the customer, who receives the details by email. */
  async confirm(me: Actor, demoId: string): Promise<void> {
    await this.change(me, demoId, ['scheduled'], async (tx, m) => {
      if (me.kind === 'partner' && !m.starts_at) throw new RuleError('Set a time first')
      if (m.mode === 'online' && !m.meeting_link) throw new RuleError('Add the meeting link first')
      if (m.mode === 'in_person' && !m.place) throw new RuleError('Add the place first')
      await tx.rows(`UPDATE core.demos SET status = 'confirmed' WHERE id = $1`, [demoId])
      await this.closeTasks(tx, demoId)
      await mailMeeting(tx, { ...m, status: 'confirmed' }, `Your ${meetingName(m.kind).toLowerCase()} is confirmed.`)
      return { type: 'demo.confirmed', summary: `${name(m, true)} confirmed` }
    })
  }

  async complete(me: Actor, demoId: string, r: DemoResult): Promise<void> {
    await this.change(me, demoId, ['scheduled', 'confirmed'], async (tx, m) => {
      if (m.starts_at > this.clock.now()) throw new RuleError('This meeting has not happened yet')
      await this.assertNeutral(tx, me, m, [r.attended, r.outcome, r.questions, r.nextStep, r.recordingLink])
      await tx.rows(`UPDATE core.demos SET status = 'completed', attended = $2, outcome = $3, questions = $4, next_step = $5, recording_link = $6, closed_at = $7 WHERE id = $1`, [demoId, r.attended, r.outcome, r.questions ?? null, r.nextStep ?? null, r.recordingLink ?? null, this.clock.now()])
      await this.closeTasks(tx, demoId)
      const order = STAGE_TYPES as readonly string[]
      const next = (m.workflow as Workflow).find((s) => s.type === 'demo')
      if (next && m.kind === 'demo' && m.opportunity_id && order.indexOf(m.stage_type) < order.indexOf('demo')) await this.pipeline.setStage(tx, me, { ...m, id: m.opportunity_id, ref: m.deal_ref }, next, { demoDate: m.starts_at.toISOString().slice(0, 10), outcome: r.outcome })
      return { type: 'demo.completed', summary: `${name(m, true)} completed` }
    })
  }
  async close(me: Actor, demoId: string, status: 'no_show' | 'cancelled', reason: string): Promise<void> {
    await this.change(me, demoId, status === 'no_show' ? ['scheduled', 'confirmed'] : ['requested', 'scheduled', 'confirmed'], async (tx, m) => {
      if (status === 'no_show' && (!m.starts_at || m.starts_at > this.clock.now())) throw new RuleError('This meeting has not happened yet')
      await this.assertNeutral(tx, me, m, [reason])
      await tx.rows(`UPDATE core.demos SET status = $2, outcome = $3, closed_at = $4, sequence = sequence + 1 WHERE id = $1`, [demoId, status, reason, this.clock.now()])
      await this.closeTasks(tx, demoId)
      // The customer already knows this time, so they must also learn that it is off.
      if (m.status !== 'requested' && status === 'cancelled' && m.starts_at > this.clock.now()) await mailMeeting(tx, { ...m, status, sequence: m.sequence + 1 }, 'Your meeting is cancelled. Write to us if you want a new time.')
      return { type: `demo.${status}`, summary: status === 'no_show' ? `Customer missed ${name(m)}` : `${name(m, true)} cancelled` }
    })
  }

  private async change(me: Actor, demoId: string, from: string[], work: (tx: Tx, m: Row) => Promise<{ type: string; summary: string }>): Promise<void> {
    if (me.kind === 'partner') await must(this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => tx.row(`SELECT 1 FROM partner_api.demos WHERE id = $1`, [demoId])), 'Meeting')
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      await tx.rows(`SELECT 1 FROM core.opportunities WHERE id = (SELECT opportunity_id FROM core.demos WHERE id = $1) FOR UPDATE`, [demoId])
      const m = await must(tx.row(`${MEETING} WHERE m.id = $1 FOR UPDATE OF m`, [demoId]), 'Meeting')
      if (!from.includes(m.status)) throw new RuleError(`This meeting is ${m.status.replace('_', ' ')}`)
      const e = await work(tx, m)
      if (m.lead_id) await this.leads.touch(tx, m.lead_id)
      await recordEvent(tx, me, { ...e, subject: ['demo', demoId], opportunityId: m.opportunity_id, partnerOrgId: m.partner_org_id, supplierOrgId: m.supplier_org_id, visibleTo: ['partner'] })
    })
  }
  /** The partner reads the desk's notes at once, so they must be clean when written. */
  private async assertNeutral(tx: Tx, me: Actor, m: Row, texts: Array<string | undefined>): Promise<void> {
    if (me.kind === 'platform') await assertHidden(tx, m.product_id, texts)
  }
  private async closeTasks(tx: Tx, demoId: string): Promise<void> {
    await tx.rows(`UPDATE core.tasks SET status = 'done', done_at = now() WHERE status = 'open' AND (dedupe_key = 'demo:' || $1 OR dedupe_key LIKE 'demo-confirm:' || $1 || ':%')`, [demoId])
  }

  /** The customer's opinion, asked for on their private page. */
  async rate(demoId: string, rating: number, feedback?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const m = await must(tx.row(`UPDATE core.demos SET rating = $2, feedback = $3 WHERE id = $1 AND status = 'completed' AND rating IS NULL RETURNING ref, kind, opportunity_id`, [demoId, rating, feedback ?? null]), 'Completed demo')
      await recordEvent(tx, 'customer', { type: 'demo.rated', subject: ['demo', demoId], opportunityId: m.opportunity_id, visibleTo: ['partner'], summary: `Customer rated ${name(m)}` })
    })
  }

  /** One day before, both sides and the customer are reminded. */
  async remind(tx: Tx): Promise<void> {
    const now = this.clock.now()
    for (const { id } of await tx.rows(`UPDATE core.demos SET reminded_at = $1 WHERE status = 'confirmed' AND reminded_at IS NULL AND starts_at BETWEEN $1 AND $2 RETURNING id`, [now, addDays(now, 1)])) {
      const m = await must(tx.row(`${MEETING} WHERE m.id = $1`, [id]), 'Meeting')
      const notice = { action: 'deals', title: `${name(m, true)} with ${m.company_name} is tomorrow`, opportunityId: m.opportunity_id, email: true } as const
      if (m.partner_org_id && m.partner_org_id !== HOUSE) await notify(tx, { ...notice, orgId: m.partner_org_id, place: 'meetings' })
      await notifyDesk(tx, { ...notice, place: 'demos' })
      await mailMeeting(tx, m, `A reminder: your ${meetingName(m.kind).toLowerCase()} is tomorrow.`)
    }
  }
}
