import type { Row, Tx } from '@app/db'
import { addDays, parseTable } from '@app/domain'
import { Inject, Injectable } from '@nestjs/common'
import { LeadsService } from '../leads/leads.service.ts'
import { type Actor, Clock, Db, must, notify, notifyDesk, openTask, closeTask, recordEvent, requireActive, RuleError } from '../shared/core.ts'

export interface ContactInput { purpose: 'finance' | 'operations' | 'legal'; name: string; email: string; phone?: string }
export interface AnnouncementInput { title: string; body: string; audience: 'all' | 'individual' | 'organization'; startsOn: string; endsOn: string }
/** Days before a document runs out on which its owner is warned. 0 is the day after. */
const WARN = [30, 7, 0]
const COLUMNS = ['product', 'company', 'country', 'website', 'contact name', 'contact email', 'phone', 'requirement', 'consent'] as const

/** What an organization keeps about itself: contacts, documents, its start from a personal account, and what the platform announces. */
@Injectable()
export class OrganizationService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(LeadsService) private leads: LeadsService) {}

  // Contacts
  contacts(orgId: string) { return this.db.system((tx) => tx.rows(`SELECT id, purpose, name, email, phone FROM core.org_contacts WHERE org_id = $1 AND removed_at IS NULL ORDER BY purpose, name`, [orgId])) }
  async addContact(me: Actor, c: ContactInput): Promise<void> {
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      const { n } = await must(tx.row(`SELECT count(*)::int AS n FROM core.org_contacts WHERE org_id = $1 AND removed_at IS NULL`, [me.orgId]), 'Contacts')
      if (n >= 10) throw new RuleError('You can have up to 10 contacts')
      await tx.rows(`INSERT INTO core.org_contacts (org_id, purpose, name, email, phone) VALUES ($1, $2, $3, $4, $5)`, [me.orgId, c.purpose, c.name, c.email, c.phone ?? null])
      await recordEvent(tx, me, { type: 'organization.contact_added', subject: ['organization', me.orgId], summary: `Contact added for ${c.purpose}` })
    })
  }
  async removeContact(me: Actor, id: string): Promise<void> {
    await this.db.system(async (tx) => {
      const live = await tx.rows(`SELECT id FROM core.org_contacts WHERE org_id = $1 AND removed_at IS NULL FOR UPDATE`, [me.orgId])
      if (!live.some((c) => c.id === id)) throw new RuleError('This contact has already been removed')
      if (live.length === 1) throw new RuleError('Keep at least one contact. Add another before removing this one.')
      await tx.rows(`UPDATE core.org_contacts SET removed_at = $2 WHERE id = $1`, [id, this.clock.now()])
      await recordEvent(tx, me, { type: 'organization.contact_removed', subject: ['organization', me.orgId], summary: 'Contact removed' })
    })
  }

  /** Warns before a document runs out, and once it has. */
  async documentWarnings(tx: Tx): Promise<void> {
    const now = this.clock.now(), today = now.toISOString().slice(0, 10)
    const due = await tx.rows(`SELECT id, org_id, label, (expires_on - $1::date)::int AS left FROM core.files WHERE purpose = 'verification' AND replaced_at IS NULL AND expires_on <= $1::date + 30`, [today])
    for (const f of due) {
      const step = f.left < 0 ? 0 : f.left <= 7 ? 7 : 30
      if (!WARN.includes(step) || !(await tx.row(`INSERT INTO core.document_notices (file_id, days, sent_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING days`, [f.id, step, now]))) continue
      const title = step === 0 ? `Your ${f.label} has expired. Send a new one to withdraw money again.` : `Your ${f.label} expires on ${addDays(now, f.left).toISOString().slice(0, 10)}. Send a new one before then.`
      await notify(tx, { orgId: f.org_id, action: 'account', category: 'security', title, place: 'account', email: true })
    }
  }

  // From a personal account to an organization
  conversion(orgId: string) { return this.db.system((tx) => tx.row(`SELECT name, status, note, requested_at FROM core.conversion_requests WHERE org_id = $1 ORDER BY requested_at DESC LIMIT 1`, [orgId])) }
  async requestConversion(me: Actor, name: string, country: string): Promise<void> {
    await this.db.system(async (tx) => {
      await requireActive(tx, me)
      await this.assertCanConvert(tx, me.orgId, me.userId)
      const r = await tx.row(`INSERT INTO core.conversion_requests (org_id, user_id, name, country, requested_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`, [me.orgId, me.userId, name, country, this.clock.now()])
      if (!r) throw new RuleError('Your request is already being checked')
      await openTask(tx, { key: `conversion:${r.id}`, kind: 'verify_organization', title: `${me.orgName} asked to start an organization: ${name}`, dueAt: addDays(this.clock.now(), 3) })
      await notifyDesk(tx, { title: `${me.orgName} asked to start an organization` })
      await recordEvent(tx, me, { type: 'organization.conversion_requested', subject: ['organization', me.orgId], summary: 'Asked to start an organization' })
    })
  }
  async decideConversion(me: Actor, id: string, approve: boolean, note?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const r = await must(tx.row(`SELECT * FROM core.conversion_requests WHERE id = $1 AND status = 'requested' FOR UPDATE`, [id]), 'Request')
      let orgId: string | null = null
      if (approve) {
        await this.assertCanConvert(tx, r.org_id, r.user_id)
        // The new organization has its own identity. Referrals, earnings and codes stay with the person.
        orgId = (await must(tx.row(`INSERT INTO core.organizations (kind, name, country, status, account_type, terms_accepted_at) VALUES ('partner', $1, $2, 'active', 'organization', $3) RETURNING id`, [r.name, r.country, this.clock.now()]), 'Organization')).id
        await tx.rows(`INSERT INTO core.memberships (user_id, org_id, role) VALUES ($1, $2, 'owner')`, [r.user_id, orgId])
      }
      await tx.rows(`UPDATE core.conversion_requests SET status = $2, note = $3, created_org_id = $4, decided_by = $5, decided_at = $6 WHERE id = $1`, [id, approve ? 'approved' : 'declined', note ?? null, orgId, me.userId, this.clock.now()])
      await closeTask(tx, `conversion:${id}`)
      await notify(tx, { orgId: r.org_id, userId: r.user_id, category: 'security', title: approve ? `${r.name} is ready. Switch to it from the account menu.` : `Your request to start an organization was not accepted`, email: true })
      await recordEvent(tx, me, { type: `organization.conversion_${approve ? 'approved' : 'declined'}`, subject: ['organization', r.org_id], summary: `Organization request ${approve ? 'approved' : 'declined'}` })
    })
  }
  private async assertCanConvert(tx: Tx, orgId: string, userId: string): Promise<void> {
    const own = await must(tx.row(`SELECT account_type FROM core.organizations WHERE id = $1`, [orgId]), 'Account')
    if (own.account_type !== 'individual') throw new RuleError('Only a personal account can start an organization this way')
    if (await tx.row(`SELECT 1 FROM core.memberships m JOIN core.organizations o ON o.id = m.org_id WHERE m.user_id = $1 AND o.account_type = 'organization'`, [userId])) throw new RuleError('You already belong to an organization')
    if (await tx.row(`SELECT 1 FROM core.tickets WHERE org_id = $1 AND status <> 'resolved' AND kind LIKE '%dispute'`, [orgId])) throw new RuleError('Finish your open dispute first')
    if (await tx.row(`SELECT 1 FROM core.payables WHERE org_id = $1 AND status IN ('pending', 'approved', 'payable', 'on_hold') GROUP BY currency HAVING sum(amount_minor) < 0`, [orgId])) throw new RuleError('This account owes money back. It has to be settled first.')
  }

  // Announcements
  async announce(me: Actor, a: AnnouncementInput): Promise<void> {
    if (a.endsOn < a.startsOn) throw new RuleError('The end date is before the start date')
    await this.db.system(async (tx) => {
      await tx.rows(`INSERT INTO core.announcements (title, body, audience, starts_on, ends_on, created_by) VALUES ($1, $2, $3, $4, $5, $6)`, [a.title, a.body, a.audience, a.startsOn, a.endsOn, me.userId])
      await this.publish(tx)
      await recordEvent(tx, me, { type: 'announcement.published', subject: ['organization', me.orgId], summary: `Announcement: ${a.title}` })
    })
  }
  /** Stops showing it from today. The record stays. */
  async endAnnouncement(id: string): Promise<void> {
    await must(this.db.system((tx) => tx.row(`UPDATE core.announcements SET ends_on = greatest(starts_on - 1, $2::date - 1), announced_at = coalesce(announced_at, now()) WHERE id = $1 RETURNING id`, [id, this.clock.now()])), 'Announcement')
  }
  allAnnouncements(): Promise<Row[]> { return this.db.system((tx) => tx.rows(`SELECT id, title, body, audience, starts_on::text, ends_on::text FROM core.announcements ORDER BY starts_on DESC, created_at DESC`)) }
  current(orgId: string, userId: string): Promise<Row[]> {
    return this.db.system((tx) => tx.rows(`SELECT a.id, a.title, a.body, d.user_id IS NOT NULL AS dismissed FROM core.announcements a JOIN core.organizations o ON o.id = $1 AND a.audience IN ('all', o.account_type) LEFT JOIN core.announcement_dismissals d ON d.announcement_id = a.id AND d.user_id = $3 WHERE $2::date BETWEEN a.starts_on AND a.ends_on ORDER BY a.starts_on DESC, a.created_at DESC`, [orgId, this.clock.now(), userId]))
  }
  /** Puts a notice away, or brings it back. Only for the person who asks. */
  async dismiss(userId: string, id: string, on: boolean): Promise<void> {
    await this.db.system(async (tx) => {
      if (!on) return void (await tx.rows(`DELETE FROM core.announcement_dismissals WHERE announcement_id = $1 AND user_id = $2`, [id, userId]))
      await must(tx.row(`SELECT 1 FROM core.announcements WHERE id = $1`, [id]), 'Announcement')
      await tx.rows(`INSERT INTO core.announcement_dismissals (announcement_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [id, userId])
    })
  }
  /** Sends the notice on the day an announcement starts. */
  async publish(tx: Tx): Promise<void> {
    const now = this.clock.now()
    for (const a of await tx.rows(`UPDATE core.announcements SET announced_at = $1 WHERE announced_at IS NULL AND $1::date BETWEEN starts_on AND ends_on RETURNING title, audience`, [now])) {
      for (const o of await tx.rows(`SELECT id FROM core.organizations WHERE kind = 'partner' AND status = 'active' AND id <> core.house() AND $1 IN ('all', account_type)`, [a.audience])) await notify(tx, { orgId: o.id, category: 'products', title: a.title })
    }
  }

  // Many referrals at once
  /** Checks each row, and on submit registers the good ones. A faulty row never stops the others. */
  async leadSheet(me: Actor, sheet: string, submit: boolean, check: (row: Record<string, unknown>) => { data?: unknown; errors: string[] }): Promise<{ rows: Array<{ line: number; company: string; errors: string[]; ref?: string }>; added: number }> {
    const table = parseTable(sheet).map((cells, i) => ({ line: i + 1, cells: cells.map((c) => c.trim()) })).filter((r) => r.cells.some(Boolean))
    const [head, ...body] = table
    const names = head?.cells.map((c) => c.toLowerCase()) ?? []
    const missing = COLUMNS.filter((c) => c !== 'website' && c !== 'phone' && !names.includes(c))
    if (missing.length) throw new RuleError(`The first row needs these headings: ${missing.join(', ')}`)
    if (!body.length) throw new RuleError('The sheet has no rows under the headings')
    if (body.length > 100) throw new RuleError('Add up to 100 referrals at a time')
    const products = await this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => tx.rows(`SELECT id, name FROM partner_api.products WHERE partnership_status = 'approved'`))
    const rows: Array<{ line: number; company: string; errors: string[]; ref?: string }> = []
    let added = 0
    for (const r of body) {
      const cell = (name: (typeof COLUMNS)[number]) => r.cells[names.indexOf(name)] || undefined
      const product = products.find((p) => p.name.toLowerCase() === cell('product')?.toLowerCase())
      const checked = check({ productId: product?.id ?? '00000000-0000-4000-8000-000000000000', companyName: cell('company') ?? '', country: (cell('country') ?? '').toUpperCase(), website: cell('website'), contactName: cell('contact name') ?? '', contactEmail: cell('contact email') ?? '', contactPhone: cell('phone'), requirement: cell('requirement') ?? '', consent: cell('consent')?.toLowerCase() === 'yes' })
      const errors = [...(product ? [] : ['Choose a product you are approved to sell, by its exact name']), ...checked.errors]
      const out = { line: r.line, company: cell('company') ?? '', errors, ref: undefined as string | undefined }
      if (submit && !errors.length) {
        try { out.ref = (await this.leads.register(me, checked.data as never)).ref; added++ } catch (e) {
          if (!(e instanceof RuleError)) throw e
          out.errors = [e.message]
        }
      }
      rows.push(out)
    }
    return { rows, added }
  }
}
