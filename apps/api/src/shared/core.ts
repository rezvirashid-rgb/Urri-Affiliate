import { Database, databaseUrls, type Row, type Tx } from '@app/db'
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

export type OrgKind = 'platform' | 'partner' | 'supplier'
export type Role = 'admin' | 'coordinator' | 'sales' | 'finance'
export interface Actor { userId: string; userName: string; orgId: string; orgName: string; kind: OrgKind; role: Role }

export async function must<T extends Row = Row>(row: Promise<T | undefined>, what: string): Promise<T> {
  const found = await row
  if (!found) throw new NotFound(what)
  return found
}

type Reader = 'platform' | 'partner' | 'supplier'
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
export async function recordEvent(tx: Tx, actor: Actor | 'system' | 'customer', e: EventInput): Promise<void> {
  const who = typeof actor === 'string' ? { userId: null, orgId: null, kind: actor } : actor
  await tx.rows(
    `INSERT INTO core.domain_events (type, actor_user_id, actor_org_id, actor_kind, subject_type, subject_id, opportunity_id, partner_org_id, supplier_org_id, visible_to, summary, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [e.type, who.userId, who.orgId, who.kind, ...e.subject, e.opportunityId ?? null, e.partnerOrgId ?? null, e.supplierOrgId ?? null,
      ['platform', ...(e.visibleTo ?? [])], e.summary, toJson(e.details ?? {})],
  )
}

export const toJson = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x))

export async function setting(tx: Tx, key: string): Promise<number> {
  return (await must(tx.row(`SELECT value FROM core.settings WHERE key = $1`, [key]), `Setting ${key}`)).value
}

export async function requireActive(tx: Tx, actor: Actor): Promise<void> {
  const org = await must(tx.row(`SELECT status FROM core.organizations WHERE id = $1`, [actor.orgId]), 'Organization')
  if (org.status !== 'active') throw new RuleError(org.status === 'pending' ? 'Your account is waiting for approval' : 'Your account is suspended')
}

/** Adds a to-do once per situation. `orgId` null assigns it to the platform desk. */
export async function openTask(tx: Tx, t: { key: string; kind: string; title: string; orgId?: string | null; leadId?: string | null; opportunityId?: string | null; dueAt: Date }): Promise<void> {
  await tx.rows(
    `INSERT INTO core.tasks (dedupe_key, kind, title, org_id, lead_id, opportunity_id, due_at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (dedupe_key) DO NOTHING`,
    [t.key, t.kind, t.title, t.orgId ?? null, t.leadId ?? null, t.opportunityId ?? null, t.dueAt],
  )
}
export async function closeTask(tx: Tx, key: string): Promise<void> {
  // Also closes the platform's reminder that this task was overdue.
  await tx.rows(`UPDATE core.tasks SET status = 'done' WHERE dedupe_key = $1 OR dedupe_key IN (SELECT 'late:' || id FROM core.tasks WHERE dedupe_key = $1)`, [key])
}
