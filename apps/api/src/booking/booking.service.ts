import type { Row, Tx } from '@app/db'
import { addDays, freeTimes, inZone, isTimeZone, meetingName, type MeetingKind, MEETINGS, momentIn, screenText, type Span, type WeekHours } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { assertHidden, hiddenNames } from '../catalogue/catalogue.service.ts'
import { CrmService, type EnquiryInput } from '../crm/crm.service.ts'
import { LeadsService } from '../leads/leads.service.ts'
import { type Actor, Clock, closeTask, Db, must, notify, openTask, recordEvent, requireActive, RuleError } from '../shared/core.ts'
import { mailMeeting } from './meeting.ts'

export interface Pick { kind: MeetingKind; startsAt: string; timeZone: string; note?: string; phone?: string }
export interface Hours { timeZone: string; kinds: MeetingKind[]; meetingLink?: string; noticeHours: number; bufferMinutes: number; hours: WeekHours[] }
interface About { dealId?: string; enquiryId?: string; productId?: string | null; partnerOrgId?: string | null; contactName: string; contactEmail: string; company: string; attendees?: string; managerId?: string }
type Who = Actor | 'customer'

const DAYS_AHEAD = 21, TAKEN = 'This time is no longer free. Choose another one.'
/** Everything about one meeting. A deal's own contact fills in for meetings made before booking existed. */
export const MEETING = `SELECT m.*, coalesce(m.product_id, o.product_id) AS product_id, coalesce(o.partner_org_id, m.partner_org_id) AS partner_org_id, coalesce(m.contact_name, l.contact_name) AS contact_name, coalesce(m.contact_email, l.contact_email) AS contact_email, coalesce(l.company_name, m.company_name) AS company_name,
  o.ref AS deal_ref, o.lead_id, o.customer_id, o.supplier_org_id, o.workflow, o.stage_key, o.stage_type, p.brand_mode, p.name AS product_name, u.name AS presenter
  FROM core.demos m LEFT JOIN core.opportunities o ON o.id = m.opportunity_id LEFT JOIN core.leads l ON l.id = o.lead_id LEFT JOIN core.products p ON p.id = coalesce(m.product_id, o.product_id) LEFT JOIN core.users u ON u.id = m.presenter_id`

/** Customers and partners pick a free time. The team's hours decide which times exist. */
@Injectable()
export class BookingService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(CrmService) private crm: CrmService, @Inject(LeadsService) private leads: LeadsService) {}

  // The team's hours --------------------------------------------------------------
  async saveHours(me: Actor, h: Hours): Promise<void> {
    if (!isTimeZone(h.timeZone)) throw new RuleError('Choose a time zone from the list')
    const days = [...h.hours].sort((a, b) => a.weekday - b.weekday || a.from - b.from)
    if (days.some((d) => d.from >= d.to)) throw new RuleError('A day must start before it ends')
    if (days.some((d, i) => i > 0 && days[i - 1]!.weekday === d.weekday && days[i - 1]!.to > d.from)) throw new RuleError('Two parts of a day overlap')
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      // Customers see this link, whatever they are interested in.
      await assertHidden(tx, null, [h.meetingLink])
      await tx.rows(`INSERT INTO core.staff_calendars (user_id, time_zone, kinds, meeting_link, notice_hours, buffer_minutes) VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (user_id) DO UPDATE SET time_zone = excluded.time_zone, kinds = excluded.kinds, meeting_link = excluded.meeting_link, notice_hours = excluded.notice_hours, buffer_minutes = excluded.buffer_minutes`, [me.userId, h.timeZone, h.kinds, h.meetingLink ?? null, h.noticeHours, h.bufferMinutes])
      await tx.rows(`DELETE FROM core.staff_hours WHERE user_id = $1`, [me.userId])
      for (const d of days) await tx.rows(`INSERT INTO core.staff_hours (user_id, weekday, from_minute, to_minute) VALUES ($1, $2, $3, $4)`, [me.userId, d.weekday, d.from, d.to])
    })
  }
  /** Whole days on the person's own calendar. Answers how many meetings are already booked in them. */
  async addTimeOff(me: Actor, from: string, to: string, note?: string): Promise<{ booked: number }> {
    if (to < from) throw new RuleError('The last day is before the first day')
    return this.db.system(async (tx) => {
      const zone = (await tx.row(`SELECT time_zone FROM core.staff_calendars WHERE user_id = $1`, [me.userId]))?.time_zone ?? 'UTC'
      // Midnight does not exist on some days with a clock change, one o'clock then does.
      const start = (day: number) => momentIn(zone, day) ?? momentIn(zone, day + 3_600_000)!
      const span = [start(Date.parse(from)), start(Date.parse(to) + 86_400_000)]
      await tx.rows(`INSERT INTO core.time_off (user_id, starts_at, ends_at, note) VALUES ($1, $2, $3, $4)`, [me.userId, ...span, note ?? null])
      return { booked: (await tx.row(`SELECT count(*)::int AS n FROM core.demos WHERE presenter_id = $1 AND busy && tstzrange($2, $3)`, [me.userId, ...span]))!.n }
    })
  }
  async removeTimeOff(me: Actor, id: string): Promise<void> { await this.db.system((tx) => must(tx.row(`DELETE FROM core.time_off WHERE id = $1 AND user_id = $2 RETURNING id`, [id, me.userId]), 'Time off')) }

  // Free times --------------------------------------------------------------------
  private async free(tx: Tx, kind: MeetingKind, except?: string): Promise<Array<{ id: string; link: string | null; load: number; times: Date[] }>> {
    const now = this.clock.now(), end = addDays(now, DAYS_AHEAD)
    const people = await tx.rows(`SELECT c.*, (SELECT count(*)::int FROM core.demos d WHERE d.presenter_id = c.user_id AND upper(d.busy) > $2) AS load FROM core.staff_calendars c WHERE $1 = ANY (c.kinds)
      AND EXISTS (SELECT 1 FROM core.memberships m JOIN core.organizations o ON o.id = m.org_id AND o.kind = 'platform' WHERE m.user_id = c.user_id) ORDER BY c.user_id`, [kind, now])
    const ids = people.map((p) => p.user_id)
    const hours = await tx.rows(`SELECT user_id, weekday, from_minute AS "from", to_minute AS "to" FROM core.staff_hours WHERE user_id = ANY ($1)`, [ids])
    const away = await tx.rows(`SELECT user_id, starts_at AS "from", ends_at AS "to" FROM core.time_off WHERE user_id = ANY ($1) AND ends_at > $2`, [ids, now])
    const busy = await tx.rows(`SELECT presenter_id AS user_id, lower(busy) AS "from", upper(busy) AS "to" FROM core.demos WHERE presenter_id = ANY ($1) AND upper(busy) > $2 AND id IS DISTINCT FROM $3
      UNION ALL SELECT b.user_id, b.starts_at, b.ends_at FROM core.external_busy b WHERE b.user_id = ANY ($1) AND b.ends_at > $2
        -- The meetings this platform put there are already counted above.
        AND NOT EXISTS (SELECT 1 FROM core.demos d WHERE d.presenter_id = b.user_id AND d.starts_at = b.starts_at AND d.starts_at + d.minutes * interval '1 minute' = b.ends_at)`, [ids, now, except ?? null])
    const of = <T>(rows: Row[], id: string) => rows.filter((r) => r.user_id === id) as T[]
    return people.map((p) => ({ id: p.user_id, link: p.meeting_link, load: p.load, times: freeTimes({ zone: p.time_zone, hours: of<WeekHours>(hours, p.user_id), away: of<Span>(away, p.user_id), busy: of<Span>(busy, p.user_id), bufferMinutes: p.buffer_minutes }, { from: new Date(now.getTime() + p.notice_hours * 3_600_000), to: end }, MEETINGS[kind].minutes) }))
  }
  /** Only moments, never whose they are. */
  async times(kinds: MeetingKind[] = Object.keys(MEETINGS) as MeetingKind[]): Promise<Array<{ kind: string; name: string; minutes: number; times: string[] }>> {
    return this.db.system(async (tx) => {
      const out = []
      for (const kind of kinds) out.push({ kind, ...MEETINGS[kind], times: [...new Set((await this.free(tx, kind)).flatMap((p) => p.times.map((t) => t.toISOString())))].sort() })
      return out.filter((k) => k.times.length > 0)
    })
  }
  /** Picks whoever is free and has the fewest meetings ahead. `prefer` keeps the same person when a meeting moves. */
  private async take(tx: Tx, kind: MeetingKind, startsAt: Date, more: { prefer?: string; except?: string } = {}): Promise<{ id: string; link: string | null }> {
    // One booking at a time, so the second of two people is told instead of failing.
    await tx.rows(`SELECT pg_advisory_xact_lock(hashtext('booking'))`)
    const free = (await this.free(tx, kind, more.except)).filter((p) => p.times.some((t) => t.getTime() === startsAt.getTime()))
    const one = free.find((p) => p.id === more.prefer) ?? free.sort((a, b) => a.load - b.load)[0]
    if (!one) throw new RuleError(TAKEN)
    return one
  }

  // Booking -----------------------------------------------------------------------
  private async book(tx: Tx, who: Who, b: Pick, about: About): Promise<{ id: string; ref: string; key: string }> {
    if (!isTimeZone(b.timeZone)) throw new RuleError('This time zone is not known')
    if (b.kind === 'call' && !b.phone) throw new RuleError('Add the phone number we should call')
    const now = this.clock.now(), startsAt = new Date(b.startsAt), phone = b.kind === 'call'
    const person = await this.take(tx, b.kind, startsAt, { prefer: about.managerId })
    if (who === 'customer' && (await tx.row(`SELECT count(*)::int AS n FROM core.demos WHERE contact_email = $1 AND status IN ('scheduled', 'confirmed') AND starts_at > $2`, [about.contactEmail, now]))!.n >= 3) throw new RuleError('You already have three meetings planned. Move or cancel one of them first.')
    // The partner reads the note, so one that names the hidden supplier goes to the desk alone.
    const names = await hiddenNames(tx, about.productId ?? null), note = b.note ?? '', named = screenText(note, { supplierIdentifiers: names }).some((f) => f.kind === 'supplier_name')
    if (who !== 'customer' && who.kind === 'platform') await assertHidden(tx, about.productId ?? null, [note])
    const { id } = await must(tx.row(`INSERT INTO core.demos (kind, opportunity_id, enquiry_id, product_id, partner_org_id, contact_name, contact_email, company_name, requested_by, mode, attendees, focus, status, starts_at, minutes, time_zone, place, meeting_link, presenter_id, created_at, reminded_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'scheduled', $13, $14, $15, $16, $17, $18, $19, $20) RETURNING id`,
      [b.kind, about.dealId ?? null, about.enquiryId ?? null, about.productId ?? null, about.partnerOrgId ?? null, about.contactName, about.contactEmail, about.company, who === 'customer' ? null : who.userId, phone ? 'phone' : 'online', about.attendees ?? about.contactName, named ? '' : note, startsAt, MEETINGS[b.kind].minutes, b.timeZone, phone ? b.phone : null, person.link, person.id, now,
        // Whoever books for tomorrow needs no reminder an hour later.
        startsAt < addDays(now, 1) ? now : null]), 'Meeting')
    const m = await this.ready(tx, id)
    if (named) await openTask(tx, { key: `demo-note:${id}`, kind: 'arrange_demo', title: `${m.ref}: this note names a supplier, so only you see it. ${note.slice(0, 300)}`, opportunityId: m.opportunity_id, dueAt: startsAt })
    await mailMeeting(tx, m, m.status === 'confirmed' ? `Your ${meetingName(m.kind).toLowerCase()} is booked.` : `We keep this time for you.`)
    await this.tell(tx, who, m, 'booked')
    return { id, ref: m.ref, key: m.manage_key }
  }
  /** Confirmed as soon as everybody knows where to go. Otherwise the desk adds the link. */
  private async ready(tx: Tx, id: string): Promise<Row> {
    const base = process.env.MEETING_BASE_URL
    if (base) await tx.rows(`UPDATE core.demos SET meeting_link = $2 WHERE id = $1 AND mode = 'online' AND meeting_link IS NULL`, [id, `${base.replace(/\/$/, '')}/${id}`])
    await tx.rows(`UPDATE core.demos SET status = CASE WHEN mode = 'online' AND meeting_link IS NULL OR mode = 'in_person' AND place IS NULL THEN 'scheduled' ELSE 'confirmed' END WHERE id = $1`, [id])
    const m = await must(tx.row(`${MEETING} WHERE m.id = $1`, [id]), 'Meeting')
    if (m.status === 'scheduled') await openTask(tx, { key: `demo-confirm:${id}:${m.starts_at.getTime()}`, kind: 'arrange_demo', title: `Add the meeting link for ${m.ref} and confirm it`, opportunityId: m.opportunity_id, dueAt: new Date(Math.min(addDays(this.clock.now(), 1).getTime(), m.starts_at.getTime())) })
    return m
  }
  private async tell(tx: Tx, who: Who, m: Row, what: 'booked' | 'moved' | 'cancelled'): Promise<void> {
    const title = `${meetingName(m.kind)} ${m.ref} with ${m.company_name} ${what}: ${inZone(m.starts_at, 'UTC')}`
    const { id: desk } = await must(tx.row(`SELECT id FROM core.organizations WHERE kind = 'platform'`), 'Platform')
    if (m.presenter_id && (who === 'customer' || who.userId !== m.presenter_id)) await notify(tx, { orgId: desk, userId: m.presenter_id, title, opportunityId: m.opportunity_id, place: 'demos', email: true })
    if (m.partner_org_id && (who === 'customer' || who.orgId !== m.partner_org_id)) await notify(tx, { orgId: m.partner_org_id, action: 'deals', title, opportunityId: m.opportunity_id, place: 'meetings', email: true })
    if (m.lead_id) await this.leads.touch(tx, m.lead_id)
    await recordEvent(tx, who, { type: `demo.${what === 'cancelled' ? 'cancelled' : m.status}`, subject: ['demo', m.id], opportunityId: m.opportunity_id, partnerOrgId: m.partner_org_id, supplierOrgId: m.supplier_org_id, visibleTo: ['partner'], summary: `${meetingName(m.kind)} ${m.ref} ${what}` })
  }

  /** From the public pages and from an account: the booking is also an enquiry, so it is handled and attributed like any other. */
  async fromEnquiry(slug: string, b: Pick, e: Omit<EnquiryInput, 'message' | 'wantsDemo'>, from: { code?: string; accountId?: string }): Promise<{ ref: string; key: string }> {
    return this.db.system(async (tx) => {
      const enquiry = await this.crm.receive(tx, slug, { ...e, contactPhone: b.phone ?? e.contactPhone, message: b.note ?? `Booked a ${meetingName(b.kind).toLowerCase()}.`, wantsDemo: b.kind === 'demo' }, { ...from, quiet: true })
      const { ref, key } = await this.book(tx, 'customer', b, { enquiryId: enquiry.id, productId: enquiry.productId, partnerOrgId: enquiry.partnerOrgId, contactName: e.contactName, contactEmail: e.contactEmail, company: e.companyName })
      return { ref, key }
    })
  }
  /** About a deal. The caller has already proven that they may see it. */
  async forDeal(who: Who, dealId: string, b: Pick & { attendees?: string }): Promise<{ id: string; ref: string }> {
    return this.db.system(async (tx) => {
      if (who !== 'customer') await requireActive(tx, who)
      const d = await must(tx.row(`SELECT o.id, o.product_id, o.partner_org_id, o.customer_id, c.manager_id, l.company_name, l.contact_name, l.contact_email, l.contact_phone FROM core.opportunities o JOIN core.leads l ON l.id = o.lead_id JOIN core.customers c ON c.id = o.customer_id WHERE o.id = $1 FOR UPDATE OF o`, [dealId]), 'Deal')
      const { id, ref } = await this.book(tx, who, { ...b, phone: b.phone ?? d.contact_phone }, { dealId, productId: d.product_id, partnerOrgId: d.partner_org_id, contactName: d.contact_name, contactEmail: d.contact_email, company: d.company_name, attendees: b.attendees, managerId: d.manager_id ?? undefined })
      // A planned review is the check-in the task asked for.
      if (b.kind === 'review') await tx.rows(`UPDATE core.tasks SET status = 'done', done_at = now() WHERE status = 'open' AND dedupe_key LIKE 'checkin:' || $1 || ':%'`, [d.customer_id])
      return { id, ref }
    })
  }
  /** A partner talks with the team, without a customer. */
  async withTeam(me: Actor, b: Pick): Promise<{ id: string; ref: string }> {
    return this.db.system(async (tx) => {
      await requireActive(tx, me)
      const { email } = await must(tx.row(`SELECT email FROM core.users WHERE id = $1`, [me.userId]), 'User')
      const { id, ref } = await this.book(tx, me, b, { partnerOrgId: me.orgId, contactName: me.userName, contactEmail: email, company: me.orgName })
      return { id, ref }
    })
  }

  // Changing ----------------------------------------------------------------------
  private async open(tx: Tx, id: string): Promise<Row> {
    const m = await must(tx.row(`${MEETING} WHERE m.id = $1 FOR UPDATE OF m`, [id]), 'Meeting')
    if (!['requested', 'scheduled', 'confirmed'].includes(m.status) || (m.starts_at && m.starts_at <= this.clock.now())) throw new RuleError('This meeting can no longer be changed')
    return m
  }
  async move(who: Who, id: string, startsAt: string, timeZone: string): Promise<void> {
    if (!isTimeZone(timeZone)) throw new RuleError('This time zone is not known')
    await this.db.system(async (tx) => {
      if (who !== 'customer') await requireActive(tx, who)
      const m = await this.open(tx, id), at = new Date(startsAt), person = await this.take(tx, m.kind, at, { prefer: m.presenter_id, except: id })
      // Another person brings their own room. A room made for this meeting alone stays.
      const link = m.mode !== 'online' ? null : !m.presenter_id || person.id === m.presenter_id ? m.meeting_link ?? person.link : person.link
      await tx.rows(`UPDATE core.demos SET starts_at = $2, minutes = $3, presenter_id = $4, meeting_link = $5, slot_id = NULL, status = 'scheduled', sequence = sequence + 1, time_zone = CASE WHEN $7 THEN $6 ELSE time_zone END, reminded_at = CASE WHEN $2 < $8::timestamptz THEN now() END WHERE id = $1`,
        [id, at, m.minutes ?? MEETINGS[m.kind as MeetingKind].minutes, person.id, link, timeZone, who === 'customer', addDays(this.clock.now(), 1)])
      await this.closeTasks(tx, id)
      const now = await this.ready(tx, id)
      await mailMeeting(tx, now, 'Your meeting has a new time.')
      await this.tell(tx, who, now, 'moved')
    })
  }
  /** Cancelled by the customer. The desk and partners close a meeting with a reason instead. */
  async cancel(id: string): Promise<void> {
    await this.db.system(async (tx) => {
      const m = await this.open(tx, id)
      await tx.rows(`UPDATE core.demos SET status = 'cancelled', outcome = 'Cancelled by the customer', closed_at = $2, sequence = sequence + 1 WHERE id = $1`, [id, this.clock.now()])
      await this.closeTasks(tx, id)
      if (!m.starts_at) return
      await mailMeeting(tx, { ...m, status: 'cancelled', sequence: m.sequence + 1 }, 'Your meeting is cancelled.')
      await this.tell(tx, 'customer', m, 'cancelled')
    })
  }
  async closeTasks(tx: Tx, id: string): Promise<void> {
    await closeTask(tx, `demo:${id}`)
    for (const t of await tx.rows(`SELECT dedupe_key FROM core.tasks WHERE status = 'open' AND dedupe_key LIKE 'demo-confirm:' || $1 || ':%'`, [id])) await closeTask(tx, t.dedupe_key)
  }
  /** Behind the link in the email. It shows this meeting and nothing else. */
  async byKey(key: string): Promise<Row> { return must(this.db.system((tx) => tx.row(`${MEETING} WHERE m.manage_key = $1`, [key])), 'Meeting') }
}
