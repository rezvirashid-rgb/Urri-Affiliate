import { Inject, Injectable } from '@nestjs/common'
import { addDays } from '@app/domain'
import { appUrl, Clock, Db, RuleError } from '../shared/core.ts'
import { seal, unseal } from '../shared/secrets.ts'
import { CALENDARS, calendarReady, calendarToken, type Provider } from './calendars.ts'

const redirect = (p: Provider) => appUrl(`/desk/calendar/${p}`)

@Injectable()
export class CalendarService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}

  async mine(userId: string): Promise<Array<{ id: string; name: string; connected: boolean; syncedAt?: Date; error?: string }>> {
    const link = await this.db.system((tx) => tx.row(`SELECT provider, synced_at, error FROM core.calendar_links WHERE user_id = $1`, [userId]))
    return (Object.keys(CALENDARS) as Provider[]).filter((p) => calendarReady(p) || link?.provider === p)
      .map((p) => ({ id: p, name: CALENDARS[p].name, connected: link?.provider === p, ...(link?.provider === p && { syncedAt: link.synced_at, error: link.error ?? undefined }) }))
  }
  url(p: Provider, state: string): string {
    if (!CALENDARS[p] || !calendarReady(p)) throw new RuleError('This calendar is not set up')
    return CALENDARS[p].consentUrl(redirect(p), state)
  }
  async connect(userId: string, p: Provider, code: string): Promise<void> {
    if (!CALENDARS[p] || !calendarReady(p)) throw new RuleError('This calendar is not set up')
    const t = await calendarToken(p, { grant_type: 'authorization_code', code, redirect_uri: redirect(p) }).catch((e) => { console.error(e); throw new RuleError('The calendar could not be connected. Try again.') })
    if (!t.refresh) throw new RuleError('The calendar did not allow access when you are away. Try again and accept everything it asks.')
    await this.db.system((tx) => tx.rows(`INSERT INTO core.calendar_links (user_id, provider, token_sealed, connected_at) VALUES ($1, $2, $3, $4)
      ON CONFLICT (user_id) DO UPDATE SET provider = excluded.provider, token_sealed = excluded.token_sealed, connected_at = excluded.connected_at, error = NULL`, [userId, p, seal(t.refresh, userId), this.clock.now()]))
    await this.sync(userId)
  }
  async disconnect(userId: string): Promise<void> {
    await this.db.system(async (tx) => { for (const t of ['calendar_links', 'external_busy', 'calendar_events']) await tx.rows(`DELETE FROM core.${t} WHERE user_id = $1`, [userId]) })
  }

  /** Sends booked meetings out, then reads busy times back. One broken calendar does not stop the others. */
  async sync(only?: string): Promise<void> {
    const links = await this.db.system((tx) => tx.rows(`SELECT * FROM core.calendar_links WHERE $1::uuid IS NULL OR user_id = $1`, [only ?? null]))
    for (const link of links) {
      const p = link.provider as Provider, now = this.clock.now()
      if (!calendarReady(p)) continue
      try {
        const { access } = await calendarToken(p, { grant_type: 'refresh_token', refresh_token: unseal<string>(link.token_sealed, link.user_id) })
        const due = await this.db.system((tx) => tx.rows(`SELECT d.id, d.status, d.sequence, d.starts_at, d.minutes, d.company_name, d.meeting_link, e.event_id FROM core.demos d
          LEFT JOIN core.calendar_events e ON e.demo_id = d.id AND e.user_id = $1
          WHERE d.starts_at > $2 AND ((d.presenter_id = $1 AND d.status IN ('scheduled', 'confirmed') AND e.sequence IS DISTINCT FROM d.sequence) OR (e.event_id IS NOT NULL AND (d.status = 'cancelled' OR d.presenter_id IS DISTINCT FROM $1)))`, [link.user_id, now]))
        for (const d of due) {
          const gone = d.status === 'cancelled' || !['scheduled', 'confirmed'].includes(d.status)
          const id = await CALENDARS[p].write(access, d.event_id ?? null, gone ? null : { title: `Meeting with ${d.company_name}`, start: d.starts_at.toISOString(), end: new Date(d.starts_at.getTime() + d.minutes * 60_000).toISOString(), details: d.meeting_link ?? '' })
          await this.db.system((tx) => (gone ? tx.rows(`DELETE FROM core.calendar_events WHERE demo_id = $1 AND user_id = $2`, [d.id, link.user_id])
            : tx.rows(`INSERT INTO core.calendar_events (demo_id, user_id, event_id, sequence) VALUES ($1, $2, $3, $4) ON CONFLICT (demo_id, user_id) DO UPDATE SET event_id = excluded.event_id, sequence = excluded.sequence`, [d.id, link.user_id, id, d.sequence])))
        }
        const busy = await CALENDARS[p].busy(access, now.toISOString(), addDays(now, 60).toISOString())
        await this.db.system(async (tx) => {
          await tx.rows(`DELETE FROM core.external_busy WHERE user_id = $1`, [link.user_id])
          for (const b of busy) await tx.rows(`INSERT INTO core.external_busy VALUES ($1, $2, $3)`, [link.user_id, b.start, b.end])
          await tx.rows(`UPDATE core.calendar_links SET synced_at = $2, error = NULL WHERE user_id = $1`, [link.user_id, now])
        })
      } catch (e) {
        console.error(e)
        await this.db.system((tx) => tx.rows(`UPDATE core.calendar_links SET error = $2 WHERE user_id = $1`, [link.user_id, (e as Error).message.slice(0, 200)]))
      }
    }
  }
}
