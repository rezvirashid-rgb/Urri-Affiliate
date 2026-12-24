import type { Row, Tx } from '@app/db'
import { addDays, screenText, STAGE_TYPES, type Workflow } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { assertHidden, hiddenNames } from '../catalogue/catalogue.service.ts'
import { portalLink } from '../customers/links.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { type Actor, Clock, closeTask, Db, must, notify, openTask, queueEmail, recordEvent, requireActive, RuleError } from '../shared/core.ts'
import { PipelineService } from './pipeline.service.ts'

export interface DemoRequest { mode: 'online' | 'in_person'; attendees: string; focus: string; preferredTimes?: string; slotId?: string }
export interface DemoPlan { startsAt: string; minutes: number; meetingLink?: string; place?: string; presenterId?: string }
export interface DemoResult { attended: string; outcome: string; questions?: string; nextStep?: string; recordingLink?: string }

/** From a request to feedback. On platform-branded products every word and link is neutral before others see it. */
@Injectable()
export class DemosService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(PipelineService) private pipeline: PipelineService, @Inject(LeadsService) private leads: LeadsService) {}

  // Availability ----------------------------------------------------------------
  async addSlot(me: Actor, s: { offerId: string; startsAt: string; minutes: number; mode: string; place?: string }): Promise<void> {
    if (new Date(s.startsAt) <= this.clock.now()) throw new RuleError('Choose a time in the future')
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      await must(tx.row(`SELECT 1 FROM core.supplier_offers WHERE id = $1 AND (supplier_org_id = $2 OR $3) AND status = 'approved'`, [s.offerId, me.orgId, me.kind === 'platform']), 'Approved offer')
      await tx.rows(`INSERT INTO core.demo_slots (offer_id, starts_at, minutes, mode, place) VALUES ($1, $2, $3, $4, $5)`, [s.offerId, s.startsAt, s.minutes, s.mode, s.place ?? null])
    })
  }
  async cancelSlot(me: Actor, id: string): Promise<void> {
    await this.db.system(async (tx) => {
      if (await tx.row(`SELECT 1 FROM core.demos WHERE slot_id = $1 AND status IN ('requested', 'scheduled', 'confirmed')`, [id])) throw new RuleError('A customer has booked this time. Cancel or move the demo first.')
      await must(tx.row(`UPDATE core.demo_slots s SET cancelled = true FROM core.supplier_offers f WHERE s.id = $1 AND f.id = s.offer_id AND (f.supplier_org_id = $2 OR $3) RETURNING s.id`, [id, me.orgId, me.kind === 'platform']), 'Time')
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
      const names = await hiddenNames(tx, d.product_id)
      if (me.kind !== 'platform' && names.length && screenText([r.attendees, r.focus, r.preferredTimes].join('\n')).some((f) => f.kind === 'email' || f.kind === 'phone' || f.kind === 'link')) throw new RuleError('Leave out emails, phone numbers and links. The platform shares what is needed.')
      let slot: Row | undefined
      if (r.slotId) {
        slot = await must(tx.row(`SELECT s.* FROM core.demo_slots s JOIN core.current_sources c ON c.offer_id = s.offer_id WHERE s.id = $1 AND c.product_id = $2 AND NOT s.cancelled AND s.starts_at > $3 FOR UPDATE OF s`, [r.slotId, d.product_id, now]), 'Time')
        if (await tx.row(`SELECT 1 FROM core.demos WHERE slot_id = $1 AND status <> 'cancelled'`, [r.slotId])) throw new RuleError('Someone just took this time. Choose another one.')
      }
      const m = await must(tx.row(
        `INSERT INTO core.demos (opportunity_id, slot_id, requested_by, mode, attendees, focus, preferred_times, status, starts_at, minutes, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id, ref`,
        [dealId, slot?.id ?? null, me.userId, slot?.mode ?? r.mode, r.attendees, r.focus, r.preferredTimes ?? null, slot ? 'scheduled' : 'requested', slot?.starts_at ?? null, slot?.minutes ?? null, now]), 'Demo')
      await openTask(tx, { key: `demo:${m.id}`, kind: 'arrange_demo', title: slot ? `Confirm demo ${m.ref}` : `Set a time for demo ${m.ref}`, orgId: d.brand_mode === 'platform' && slot ? null : d.supplier_org_id, opportunityId: dealId, dueAt: addDays(now, 2) })
      await this.leads.touch(tx, d.lead_id)
      await recordEvent(tx, me, { type: 'demo.requested', subject: ['demo', m.id], opportunityId: dealId, partnerOrgId: d.partner_org_id, supplierOrgId: d.supplier_org_id, visibleTo: ['partner', 'supplier'], summary: `Demo ${m.ref} requested` })
      return { id: m.id }
    })
  }

  /** Sets or moves the time. The company may do this too, but on a hidden product only the platform adds the link, place or presenter's address. */
  async schedule(me: Actor, demoId: string, p: DemoPlan): Promise<void> {
    if (new Date(p.startsAt) <= this.clock.now()) throw new RuleError('Choose a time in the future')
    await this.change(me, demoId, ['requested', 'scheduled', 'confirmed'], async (tx, m) => {
      if (me.kind === 'partner') throw new RuleError('The product team sets the time')
      const hidden = m.brand_mode === 'platform'
      if (hidden && me.kind === 'supplier' && (p.meetingLink || p.place)) throw new RuleError('The platform adds the meeting link or place for this product')
      if (p.presenterId) await must(tx.row(`SELECT 1 FROM core.memberships WHERE user_id = $1 AND org_id = $2`, [p.presenterId, me.orgId]), 'Presenter')
      if (hidden) await assertHidden(tx, m.product_id, [p.place, p.meetingLink])
      const base = process.env.MEETING_BASE_URL
      const link = p.meetingLink ?? m.meeting_link ?? (m.mode === 'online' && base ? `${base.replace(/\/$/, '')}/${m.id}` : null)
      await tx.rows(`UPDATE core.demos SET status = 'scheduled', starts_at = $2, minutes = $3, meeting_link = $4, place = coalesce($5, place), presenter_id = coalesce($6, presenter_id), slot_id = CASE WHEN starts_at IS DISTINCT FROM $2 THEN NULL ELSE slot_id END, reminded_at = NULL WHERE id = $1`,
        [demoId, p.startsAt, p.minutes, link, p.place ?? null, p.presenterId ?? null])
      await openTask(tx, { key: `demo-confirm:${demoId}:${new Date(p.startsAt).getTime()}`, kind: 'arrange_demo', title: `Confirm demo ${m.ref} with the customer`, opportunityId: m.opportunity_id, dueAt: addDays(this.clock.now(), 1) })
      await closeTask(tx, `demo:${demoId}`)
      return { type: 'demo.scheduled', summary: `Demo ${m.ref} scheduled` }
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
      await this.mailCustomer(tx, m)
      return { type: 'demo.confirmed', summary: `Demo ${m.ref} confirmed` }
    })
  }

  async complete(me: Actor, demoId: string, r: DemoResult): Promise<void> {
    await this.change(me, demoId, ['scheduled', 'confirmed'], async (tx, m) => {
      if (m.starts_at > this.clock.now()) throw new RuleError('This demo has not happened yet')
      await this.assertNeutral(tx, me, m, [r.attended, r.outcome, r.questions, r.nextStep, r.recordingLink])
      await tx.rows(`UPDATE core.demos SET status = 'completed', attended = $2, outcome = $3, questions = $4, next_step = $5, recording_link = $6, closed_at = $7 WHERE id = $1`, [demoId, r.attended, r.outcome, r.questions ?? null, r.nextStep ?? null, r.recordingLink ?? null, this.clock.now()])
      await this.closeTasks(tx, demoId)
      const order = STAGE_TYPES as readonly string[]
      const next = (m.workflow as Workflow).find((s) => s.type === 'demo')
      if (next && order.indexOf(m.stage_type) < order.indexOf('demo')) await this.pipeline.setStage(tx, me, { ...m, id: m.opportunity_id, ref: m.deal_ref }, next, { demoDate: m.starts_at.toISOString().slice(0, 10), outcome: r.outcome })
      return { type: 'demo.completed', summary: `Demo ${m.ref} completed` }
    })
  }
  async close(me: Actor, demoId: string, status: 'no_show' | 'cancelled', reason: string): Promise<void> {
    await this.change(me, demoId, status === 'no_show' ? ['scheduled', 'confirmed'] : ['requested', 'scheduled', 'confirmed'], async (tx, m) => {
      if (status === 'no_show' && (!m.starts_at || m.starts_at > this.clock.now())) throw new RuleError('This demo has not happened yet')
      await this.assertNeutral(tx, me, m, [reason])
      await tx.rows(`UPDATE core.demos SET status = $2, outcome = $3, closed_at = $4 WHERE id = $1`, [demoId, status, reason, this.clock.now()])
      await this.closeTasks(tx, demoId)
      return { type: `demo.${status}`, summary: status === 'no_show' ? `Customer missed demo ${m.ref}` : `Demo ${m.ref} cancelled` }
    })
  }

  private async change(me: Actor, demoId: string, from: string[], work: (tx: Tx, m: Row) => Promise<{ type: string; summary: string }>): Promise<void> {
    const { opportunity_id } = await must(this.db.system((tx) => tx.row(`SELECT opportunity_id FROM core.demos WHERE id = $1`, [demoId])), 'Demo')
    await this.pipeline.authorize(me, opportunity_id)
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      const m = await must(tx.row(`SELECT m.*, o.ref AS deal_ref, o.lead_id, o.product_id, o.customer_id, o.partner_org_id, o.supplier_org_id, o.workflow, o.stage_key, o.stage_type, p.brand_mode, p.name AS product_name, l.contact_email, l.contact_name
        FROM core.demos m JOIN core.opportunities o ON o.id = m.opportunity_id JOIN core.products p ON p.id = o.product_id JOIN core.leads l ON l.id = o.lead_id WHERE m.id = $1 FOR UPDATE OF m, o`, [demoId]), 'Demo')
      if (!from.includes(m.status)) throw new RuleError(`This demo is ${m.status.replace('_', ' ')}`)
      const e = await work(tx, m)
      await this.leads.touch(tx, m.lead_id)
      await recordEvent(tx, me, { ...e, subject: ['demo', demoId], opportunityId: m.opportunity_id, partnerOrgId: m.partner_org_id, supplierOrgId: m.supplier_org_id, visibleTo: ['partner', 'supplier'] })
    })
  }
  /** Notes about a demo cross to the other side at once, so on hidden products they must be clean when written. */
  private async assertNeutral(tx: Tx, me: Actor, m: Row, texts: Array<string | undefined>): Promise<void> {
    if (me.kind === 'platform') return assertHidden(tx, m.product_id, texts)
    const names = await hiddenNames(tx, m.product_id)
    if (names.length && screenText(texts.filter(Boolean).join('\n'), { supplierIdentifiers: me.kind === 'supplier' ? names : [] }).length) throw new RuleError('Leave out company names, emails, phone numbers and links. Send recordings to the platform to share.')
  }
  private async closeTasks(tx: Tx, demoId: string): Promise<void> {
    await tx.rows(`UPDATE core.tasks SET status = 'done', done_at = now() WHERE status = 'open' AND (dedupe_key = 'demo:' || $1 OR dedupe_key LIKE 'demo-confirm:' || $1 || ':%')`, [demoId])
  }
  private async mailCustomer(tx: Tx, m: Row): Promise<void> {
    await queueEmail(tx, { to: m.contact_email, template: 'demo', values: { name: m.contact_name, product: m.product_name, when: m.starts_at.toISOString().slice(0, 16).replace('T', ' '), link: await portalLink(tx, m.customer_id, m.partner_org_id, this.clock.now()) } })
  }

  /** The customer's opinion, asked for on their private page. */
  async rate(demoId: string, rating: number, feedback?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const m = await must(tx.row(`UPDATE core.demos SET rating = $2, feedback = $3 WHERE id = $1 AND status = 'completed' AND rating IS NULL RETURNING ref, opportunity_id`, [demoId, rating, feedback ?? null]), 'Completed demo')
      await recordEvent(tx, 'customer', { type: 'demo.rated', subject: ['demo', demoId], opportunityId: m.opportunity_id, visibleTo: ['partner', 'supplier'], summary: `Customer rated demo ${m.ref}` })
    })
  }

  /** One day before, both sides and the customer are reminded. */
  async remind(tx: Tx): Promise<void> {
    const now = this.clock.now()
    for (const m of await tx.rows(
      `UPDATE core.demos m SET reminded_at = $1 FROM core.opportunities o, core.products p, core.leads l WHERE o.id = m.opportunity_id AND p.id = o.product_id AND l.id = o.lead_id AND m.status = 'confirmed' AND m.reminded_at IS NULL AND m.starts_at BETWEEN $1 AND $2
       RETURNING m.id, m.ref, m.starts_at, m.opportunity_id, o.partner_org_id, o.supplier_org_id, o.customer_id, p.name AS product_name, l.contact_email, l.contact_name`, [now, addDays(now, 1)])) {
      for (const orgId of [m.partner_org_id, m.supplier_org_id]) await notify(tx, { orgId, action: 'deals', title: `Demo ${m.ref} is tomorrow`, opportunityId: m.opportunity_id, email: true })
      await this.mailCustomer(tx, m)
    }
  }
}

/** A calendar file that opens in any calendar app. */
export function calendarFile(m: Row, platform: string): string {
  const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '')
  const clean = (v: string) => v.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n')
  const end = new Date(m.starts_at.getTime() + m.minutes * 60_000)
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Partner sales//EN', 'BEGIN:VEVENT', `UID:${m.id}@demo`, `DTSTAMP:${stamp(m.starts_at)}`, `DTSTART:${stamp(m.starts_at)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${clean(`${m.product_name} demo`)}`, `LOCATION:${clean(m.meeting_link ?? m.place ?? '')}`, `DESCRIPTION:${clean(`Arranged by ${platform}. Reference ${m.ref}.`)}`, 'END:VEVENT', 'END:VCALENDAR']
  return lines.join('\r\n')
}
