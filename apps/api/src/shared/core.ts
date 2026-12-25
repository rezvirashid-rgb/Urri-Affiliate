import { international } from '../identity/sms.ts'
import { whatsappReady } from '../outbox/whatsapp.ts'
import { BANGLA_MAIL, toBangla } from '@app/domain'
import { Database, databaseUrls, type Row, type Tx } from '@app/db'
import { type Action, effective } from '@app/domain'
import { HttpException, Injectable } from '@nestjs/common'

/** The one place the API reads the time, so tests can move it. */
@Injectable()
export class Clock {
  now(): Date { return new Date() }
}

export class Db extends Database {
  constructor(url = databaseUrls().app) { super(url) }
  async onApplicationShutdown(): Promise<void> { await this.close() }
}

/** A business rule said no. The message is written for the person using the app. */
export class RuleError extends HttpException {
  constructor(message: string) { super({ message }, 422) }
}
export class NotFound extends HttpException {
  constructor(what: string) { super({ message: `${what} not found` }, 404) }
}

/** Kinds that can sign in. Suppliers are organizations too, but only as private records of the desk. */
export type OrgKind = 'platform' | 'partner' | 'customer'
/** Holds the deals of the owner's own team. See migration 007. */
export const HOUSE = 'd1ec7000-0000-4000-8000-000000000001'
/** One of the roles listed for this kind of organization in the domain library. */
export type Role = string
/** Without a type argument: someone who sells, on the desk or for a partner. */
export interface Actor<K extends OrgKind = 'platform' | 'partner'> { userId: string; userName: string; orgId: string; orgName: string; kind: K; role: Role; can?: readonly Action[]; setUpTwoStep?: boolean }

export async function must<T extends Row = Row>(row: Promise<T | undefined>, what: string): Promise<T> {
  const found = await row
  if (!found) throw new NotFound(what)
  return found
}

type Reader = 'platform' | 'partner'
export interface EventInput {
  type: string
  subject: [type: string, id: string]
  /** Shown to everyone in `visibleTo`. Build it from fixed wording only: never a supplier name or free text. */
  summary: string
  visibleTo?: Reader[]
  opportunityId?: string | null
  partnerOrgId?: string | null
  supplierOrgId?: string | null
  /** Platform-only context, such as before/after values and reasons. */
  details?: Record<string, unknown>
}

/** Adds to the audit log in the same transaction as the change it describes. */
export async function recordEvent(tx: Tx, actor: Actor<OrgKind> | 'system' | 'customer', e: EventInput): Promise<void> {
  const who = typeof actor === 'string' ? { userId: null, orgId: null, kind: actor } : actor
  await tx.rows(
    `INSERT INTO core.domain_events (type, actor_user_id, actor_org_id, actor_kind, subject_type, subject_id, opportunity_id, partner_org_id, supplier_org_id, visible_to, summary, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [e.type, who.userId, who.orgId, who.kind, ...e.subject, e.opportunityId ?? null, e.partnerOrgId ?? null, e.supplierOrgId ?? null,
      ['platform', ...(e.visibleTo ?? [])], e.summary, toJson(e.details ?? {})],
  )
  if (!e.visibleTo?.length) return
  // The partner and the desk both hear about it, except the side that caused it.
  const deal = e.opportunityId ? await tx.row(`SELECT o.ref, o.partner_org_id, l.company_name FROM core.opportunities o JOIN core.leads l ON l.id = o.lead_id WHERE o.id = $1`, [e.opportunityId]) : undefined
  const notice = { action: /^(payment|payout|invoice)/.test(e.type) ? 'money' : 'deals', title: deal ? `${e.summary}: ${deal.company_name}` : e.summary, opportunityId: e.opportunityId, email: EMAILED.has(e.type) } as const
  const partner: string | undefined = e.partnerOrgId ?? deal?.partner_org_id
  if (partner && partner !== HOUSE && e.visibleTo.includes('partner') && partner !== who.orgId) {
    await notify(tx, { ...notice, orgId: partner })
    await queueWebhooks(tx, partner, { type: e.type, summary: e.summary, dealId: e.opportunityId ?? null, dealRef: deal?.ref ?? null })
  }
  if (deal && who.kind !== 'platform') await notifyDesk(tx, notice)
}

/** Events worth an email. Everything else is only shown in the app. */
const EMAILED = new Set(['deal.opened', 'order.created', 'payment.received', 'payment.refunded', 'quote.accepted', 'quote.declined', 'demo.scheduled', 'demo.requested', 'lead.expired', 'order.cancelled', 'demo.confirmed', 'demo.completed'])

export const CATEGORIES = ['referrals', 'earnings', 'payments', 'products', 'campaigns', 'team'] as const
/** Which setting a notice follows. Anything about sign-in or where money goes is always sent. */
const CATEGORY_OF: Record<string, (typeof CATEGORIES)[number] | 'security'> = { money: 'payments', earnings: 'earnings', products: 'products', campaigns: 'campaigns', team: 'team', account: 'security' }
export interface Notice { category?: (typeof CATEGORIES)[number] | 'security'; orgId: string; action?: Action; userId?: string; title: string; opportunityId?: string | null; place?: string; email?: boolean; mail?: Omit<Mail, 'to' | 'orgId'> }
/** Tells the people in an organization whose role covers this kind of work. */
export async function notify(tx: Tx, n: Notice): Promise<void> {
  if (n.orgId === HOUSE) return notifyDesk(tx, n)
  const people = await tx.rows(`SELECT u.id, u.email, u.notify_email, u.phone, u.whatsapp_at IS NOT NULL AS whatsapp, m.role, o.kind, cr.actions AS custom, m.granted, m.removed FROM core.memberships m JOIN core.users u ON u.id = m.user_id JOIN core.organizations o ON o.id = m.org_id LEFT JOIN core.custom_roles cr ON cr.id = m.custom_role_id WHERE m.org_id = $1 AND m.status = 'active' AND ($3::uuid IS NULL OR o.kind <> 'partner' OR EXISTS (SELECT 1 FROM core.opportunities d JOIN core.leads l ON l.id = d.lead_id WHERE d.id = $3 AND (l.partner_org_id <> m.org_id OR core.member_sees(m.org_id, m.user_id, l.created_by) OR core.member_sees(m.org_id, m.user_id, d.partner_user_id)))) AND ($2::uuid IS NULL OR u.id = $2)`, [n.orgId, n.userId ?? null, n.opportunityId ?? null])
  for (const p of people) {
    if (n.action && !effective(p.kind as OrgKind, p.role, p).includes(n.action)) continue
    const category = n.category ?? CATEGORY_OF[n.place ?? ''] ?? 'referrals'
    const chosen = category === 'security' ? undefined : await tx.row(`SELECT in_app, email FROM core.notification_prefs WHERE user_id = $1 AND category = $2`, [p.id, category])
    if (chosen?.in_app !== false) await tx.rows(`INSERT INTO core.notifications (user_id, org_id, title, opportunity_id, place) VALUES ($1, $2, $3, $4, $5)`, [p.id, n.orgId, n.title, n.opportunityId ?? null, n.place ?? ''])
    // Phones that asked for alerts get the same notices as the bell.
    if (chosen?.in_app !== false) await tx.rows(
      `WITH s AS (UPDATE core.push_subscriptions SET latest_title = $3, latest_path = $4 WHERE user_id = $1 AND org_id = $2 RETURNING endpoint)
       INSERT INTO core.outbox (channel, recipient, org_id, subject, body) SELECT 'push', endpoint, $2, 'alert', '' FROM s`,
      [p.id, n.orgId, n.title, pathOf(p.kind as OrgKind, n.opportunityId, n.place)])
    // Referral and money notices also go by WhatsApp to partners who agreed to it.
    if (p.whatsapp && p.phone && p.kind === 'partner' && ['referrals', 'payments', 'earnings'].includes(category) && whatsappReady()) {
      const to = international(p.phone)
      if (to) await tx.rows(`INSERT INTO core.outbox (channel, recipient, org_id, subject, body) VALUES ('whatsapp', $1, $2, 'notice', $3)`, [to, n.orgId, n.title])
    }
    if (chosen?.email === false) continue
    if (n.mail && p.notify_email) await queueEmail(tx, { to: p.email, orgId: n.orgId, ...n.mail })
    else if (n.email && p.notify_email) await queueEmail(tx, { to: p.email, orgId: n.orgId, template: 'update', values: { title: n.title } })
  }
  if (!n.email || n.userId) return
  // An organization's named contact for this kind of matter is told too, once.
  const category = n.category ?? CATEGORY_OF[n.place ?? ''] ?? 'referrals'
  const purpose = category === 'payments' || category === 'earnings' ? 'finance' : category === 'security' ? 'legal' : 'operations'
  for (const c of await tx.rows(`SELECT DISTINCT email FROM core.org_contacts WHERE org_id = $1 AND purpose = $2 AND removed_at IS NULL AND NOT (lower(email) = ANY ($3))`, [n.orgId, purpose, people.map((p) => p.email.toLowerCase())])) {
    await queueEmail(tx, { to: c.email, orgId: n.orgId, template: 'update', values: { title: n.title } })
  }
}

/** Tells the platform's own team. */
export async function notifyDesk(tx: Tx, n: Omit<Notice, 'orgId'>): Promise<void> {
  const desk = await must(tx.row(`SELECT id FROM core.organizations WHERE kind = 'platform'`), 'Platform')
  await notify(tx, { ...n, orgId: desk.id })
}

/** The page a notice opens, the same one the bell opens. */
const PLACES: Record<string, Record<string, string>> = { partner: { prospects: 'customers', money: 'earnings' }, platform: { account: 'approvals', tasks: '' } }
function pathOf(kind: OrgKind, deal: string | null | undefined, place: string | null | undefined): string {
  const base = kind === 'platform' ? '/desk' : kind === 'partner' ? '/partner' : '/my'
  return deal && kind !== 'customer' ? `${base}/deals/${deal}` : place ? `${base}/${PLACES[kind]?.[place] ?? place}` : base
}

/** Address of the web app, used in links that leave the platform. */
export const appUrl = (path = ''): string => `${(process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '')}${path}`

/** `above` is printed before the template, where an answer ends. */
export interface Mail { to: string; orgId?: string | null; template: string; values: Record<string, string>; replyTo?: string; above?: string; calendar?: string }
/** Fills a template the platform can edit, and queues it. Delivery happens after the transaction, with retries. */
export async function queueEmail(tx: Tx, m: Mail): Promise<void> {
  const t = await must(tx.row(`SELECT t.subject, t.body, o.name AS platform FROM core.message_templates t, core.organizations o WHERE t.key = $1 AND o.kind = 'platform'`, [m.template]), 'Message template')
  const values: Record<string, string> = { platform: t.platform, app: appUrl(), ...m.values }
  const bn = BANGLA_MAIL[m.template] && (await tx.row(`SELECT 1 FROM core.users WHERE lower(email) = lower($1) AND language = 'bn'`, [m.to])) ? BANGLA_MAIL[m.template] : undefined
  if (bn) { Object.assign(t, bn); if (values.title) values.title = toBangla(values.title) }
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (all, k) => values[k] ?? all)
  await tx.rows(`INSERT INTO core.outbox (channel, recipient, org_id, subject, body, reply_to, calendar) VALUES ('email', $1, $2, $3, $4, $5, $6)`, [m.to, m.orgId ?? null, fill(t.subject).replace(/[\r\n]+/g, ' '), (m.above ? `${m.above}\n\n` : '') + fill(t.body), m.replyTo ?? null, m.calendar ?? null])
}
async function queueWebhooks(tx: Tx, orgId: string, event: Record<string, unknown>): Promise<void> {
  await tx.rows(`INSERT INTO core.outbox (channel, recipient, webhook_id, org_id, subject, body) SELECT 'webhook', url, id, org_id, $2, $3 FROM core.webhooks WHERE org_id = $1 AND active`, [orgId, event.type, toJson({ ...event, at: new Date().toISOString() })])
}

export const toJson = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x))

export async function setting(tx: Tx, key: string): Promise<number> {
  return (await must(tx.row(`SELECT value FROM core.settings WHERE key = $1`, [key]), `Setting ${key}`)).value
}

export async function requireActive(tx: Tx, actor: Actor<OrgKind>): Promise<void> {
  const org = await must(tx.row(`SELECT status FROM core.organizations WHERE id = $1`, [actor.orgId]), 'Organization')
  if (org.status !== 'active') throw new RuleError(org.status === 'pending' ? 'Your account is waiting for approval' : 'Your account is suspended')
}

/** Adds a to-do once per situation. `orgId` null assigns it to the platform desk, which also does the partner's part of a direct sale. */
export async function openTask(tx: Tx, t: { key: string; kind: string; title: string; orgId?: string | null; leadId?: string | null; opportunityId?: string | null; assigneeId?: string | null; dueAt: Date }): Promise<void> {
  await tx.rows(
    `INSERT INTO core.tasks (dedupe_key, kind, title, org_id, lead_id, opportunity_id, due_at, assignee_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (dedupe_key) DO NOTHING`,
    [t.key, t.kind, t.title, t.orgId === HOUSE ? null : t.orgId ?? null, t.leadId ?? null, t.opportunityId ?? null, t.dueAt, t.assigneeId ?? null],
  )
}
export async function closeTask(tx: Tx, key: string): Promise<void> {
  // Also closes the platform's reminder that this task was overdue.
  await tx.rows(`UPDATE core.tasks SET status = 'done', done_at = now() WHERE dedupe_key = $1 OR dedupe_key IN (SELECT 'late:' || id FROM core.tasks WHERE dedupe_key = $1)`, [key])
}
