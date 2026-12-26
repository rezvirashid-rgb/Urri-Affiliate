import { createHash } from 'node:crypto'
import type { Database } from '@app/db'
import { HttpException } from '@nestjs/common'

/** Counts live in the database, so they hold across servers and restarts. */
let db: Database
export const useLimits = (database: Database): void => { db = database }
const fingerprint = (key: string) => createHash('sha256').update(key).digest('hex')

/** Adds one to a count that starts again after `minutes`, and says where it stands. */
export async function count(key: string, minutes: number): Promise<number> {
  const r = await db.system((tx) => tx.row(`INSERT INTO core.rate_limits AS r (key, n, until) VALUES ($1, 1, now() + make_interval(mins => $2))
    ON CONFLICT (key) DO UPDATE SET n = CASE WHEN r.until < now() THEN 1 ELSE r.n + 1 END, until = CASE WHEN r.until < now() THEN excluded.until ELSE r.until END RETURNING n`, [fingerprint(key), minutes]))
  return r!.n as number
}
export async function counted(key: string): Promise<number> {
  const r = await db.system((tx) => tx.row(`SELECT n FROM core.rate_limits WHERE key = $1 AND until >= now()`, [fingerprint(key)]))
  return (r?.n as number) ?? 0
}
export async function forget(key: string): Promise<void> {
  await db.system((tx) => tx.rows(`DELETE FROM core.rate_limits WHERE key = $1`, [fingerprint(key)]))
}
/** Slows down anyone hammering a public form. RATE_LIMITS=off is for tests and demo data. */
export async function limit(key: string, max: number, minutes: number): Promise<void> {
  if (process.env.RATE_LIMITS === 'off') return
  if (await count(key, minutes) > max) throw new HttpException('Too many requests. Please try again later.', 429)
}
