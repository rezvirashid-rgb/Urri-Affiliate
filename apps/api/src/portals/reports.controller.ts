import { randomBytes } from 'node:crypto'
import { Controller, Delete, Get, HttpCode, Inject, Param, Post } from '@nestjs/common'
import { addDays, addMonths } from '@app/domain'
import { z } from 'zod'
import { type Actor, appUrl, Clock, Db, queueEmail, RuleError } from '../shared/core.ts'
import { Audience, Id, Input, Me, Public } from '../shared/http.ts'

/** What each side may have sent, and whether it is about money. */
const REPORTS: Record<string, Record<string, { title: string; money?: true }>> = {
  partner: { leads: { title: 'leads report' }, deals: { title: 'deals report' }, earnings: { title: 'earnings report', money: true }, payouts: { title: 'payouts report', money: true } },
  platform: { leads: { title: 'leads report' }, invoices: { title: 'invoices report', money: true }, payables: { title: 'amounts owed report', money: true }, payouts: { title: 'payouts report', money: true } },
}
const mayMoney = (me: Actor) => (me.kind === 'platform' ? ['admin', 'finance'].includes(me.role) : !!(me.can as string[] | undefined)?.includes('money'))
const allowed = (me: Actor) => Object.entries(REPORTS[me.kind] ?? {}).filter(([, r]) => !r.money || mayMoney(me))
const next = (from: Date, every: string) => (every === 'week' ? addDays(from, 7) : addMonths(from, 1))

@Audience('partner', 'platform') @Controller('reports')
export class ReportEmailsController {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}
  @Get() async mine(@Me() me: Actor) {
    return { reports: allowed(me).map(([key, r]) => ({ key, title: r.title })), chosen: await this.db.system((tx) => tx.rows(`SELECT id, report, every, next_at FROM core.report_emails WHERE org_id = $1 AND user_id = $2 ORDER BY report`, [me.orgId, me.userId])) }
  }
  @Post() @HttpCode(204) async choose(@Me() me: Actor, @Input(z.object({ report: z.string().max(30), every: z.enum(['week', 'month']) })) b: { report: string; every: 'week' | 'month' }) {
    if (!allowed(me).some(([k]) => k === b.report)) throw new RuleError('Your role does not include this report')
    await this.db.system((tx) => tx.rows(`INSERT INTO core.report_emails (org_id, user_id, report, every, next_at, stop_token) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (org_id, user_id, report) DO UPDATE SET every = excluded.every, next_at = excluded.next_at`, [me.orgId, me.userId, b.report, b.every, next(this.clock.now(), b.every), randomBytes(24).toString('base64url')]))
  }
  @Delete(':id') @HttpCode(204) async stop(@Me() me: Actor, @Id() id: string) { await this.db.system((tx) => tx.rows(`DELETE FROM core.report_emails WHERE id = $1 AND org_id = $2 AND user_id = $3`, [id, me.orgId, me.userId])) }
}

/** The link in the email stops that one report, without signing in. */
@Controller('public/report-stop')
export class ReportStopController {
  constructor(@Inject(Db) private db: Db) {}
  @Public() @Post(':token') @HttpCode(204) async stop(@Param('token') token: string) { await this.db.system((tx) => tx.rows(`DELETE FROM core.report_emails WHERE stop_token = $1`, [token])) }
}

/** Sends what has fallen due. The email carries a link, never figures, so only a signed-in person with the right role reads them. */
export async function sendReports(db: Db, now: Date): Promise<void> {
  await db.system(async (tx) => {
    for (const r of await tx.rows(`SELECT e.*, u.name, u.email FROM core.report_emails e JOIN core.users u ON u.id = e.user_id JOIN core.memberships m ON m.user_id = e.user_id AND m.org_id = e.org_id JOIN core.organizations o ON o.id = e.org_id
      WHERE e.next_at <= $1 AND o.status = 'active' FOR UPDATE OF e SKIP LOCKED`, [now])) {
      const from = (r.every === 'week' ? addDays(now, -7) : addMonths(now, -1)).toISOString().slice(0, 10), to = now.toISOString().slice(0, 10)
      const title = Object.values(REPORTS).map((x) => x[r.report]?.title).find(Boolean) ?? 'report'
      await queueEmail(tx, { to: r.email, orgId: r.org_id, template: 'report', values: { name: r.name, title, from, to, link: appUrl(`/download/insights/export/${r.report}?from=${from}&to=${to}&format=xlsx`), stop: appUrl(`/reports/stop/${r.stop_token}`) } })
      await tx.rows(`UPDATE core.report_emails SET next_at = $2 WHERE id = $1`, [r.id, next(now, r.every)])
    }
  })
}
