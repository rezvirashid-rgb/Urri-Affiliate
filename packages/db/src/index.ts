import { readdir, readFile } from 'node:fs/promises'
import pg from 'pg'

// Money arrives as bigint. Counts should be cast to int in SQL.
pg.types.setTypeParser(20, (v) => BigInt(v))

const MIGRATIONS = new URL('../migrations/', import.meta.url)
// app_supplier has no rights since migration 006. The older migrations still name it, so it must exist.
const ROLES = ['app_system', 'app_partner', 'app_supplier', 'app_customer'] as const

export type Row = Record<string, any>
export type Audience =
  | { as: 'system'; userId?: string }
  | { as: 'partner'; orgId: string; userId?: string }
  | { as: 'customer'; orderId?: string; customerId?: string; partnerId?: string; accountId?: string }

export interface Tx {
  /** All rows. */
  rows<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>
  /** First row, or undefined. */
  row<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T | undefined>
}

export class Database {
  readonly pool: pg.Pool
  constructor(url: string, max = 10) {
    // No request may hold the database for long.
    this.pool = new pg.Pool({ connectionString: url, max, statement_timeout: 20_000, idle_in_transaction_session_timeout: 60_000 })
  }

  /** Runs `work` in one transaction with only the rights of the given audience. */
  async run<T>(who: Audience, work: (tx: Tx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    let broken: Error | undefined
    try {
      await client.query('BEGIN')
      await client.query(`SET LOCAL ROLE app_${who.as}`)
      const { orgId = '', userId = '', orderId = '', customerId = '', partnerId = '', accountId = '' } = who as { [k: string]: string | undefined }
      await client.query(`SELECT set_config('app.org_id', $1, true), set_config('app.user_id', $2, true), set_config('app.order_id', $3, true), set_config('app.customer_id', $4, true), set_config('app.partner_id', $5, true), set_config('app.account_id', $6, true)`,
        [orgId, userId, orderId, customerId, partnerId, accountId])
      const tx: Tx = {
        rows: async (sql, params) => (await client.query(sql, params as unknown[])).rows,
        row: async (sql, params) => (await client.query(sql, params as unknown[])).rows[0],
      }
      const result = await work(tx)
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch((e: Error) => { broken = e })
      throw error
    } finally {
      client.release(broken)
    }
  }

  system<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.run({ as: 'system' }, work)
  }

  close(): Promise<void> {
    return this.pool.end()
  }
}

/** Creates roles if needed and applies any migration that has not run yet. */
export async function migrate(adminUrl: string, appUrl: string, last?: string): Promise<string[]> {
  const client = new pg.Client({ connectionString: adminUrl })
  await client.connect()
  try {
    await client.query(`SELECT pg_advisory_lock(727001)`)
    const login = new URL(appUrl)
    const user = decodeURIComponent(login.username)
    const password = decodeURIComponent(login.password)
    for (const role of ROLES) await ensureRole(client, role, 'NOLOGIN')
    await ensureRole(client, user, `LOGIN NOINHERIT PASSWORD ${client.escapeLiteral(password)}`)
    for (const role of ROLES) {
      const member = await client.query(`SELECT 1 FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid JOIN pg_roles u ON u.oid = m.member WHERE g.rolname = $1 AND u.rolname = $2`, [role, user])
      if (!member.rowCount) await client.query(`GRANT ${role} TO ${client.escapeIdentifier(user)}`)
    }

    await client.query('CREATE TABLE IF NOT EXISTS public.migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
    const done = new Set((await client.query('SELECT name FROM public.migrations')).rows.map((r) => r.name))
    const applied: string[] = []
    for (const name of (await readdir(MIGRATIONS)).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(name) || (last && name > last)) continue
      await client.query('BEGIN')
      try {
        await client.query(await readFile(new URL(name, MIGRATIONS), 'utf8'))
        await client.query('RESET search_path')
        await client.query('INSERT INTO public.migrations (name) VALUES ($1)', [name])
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw new Error(`Migration ${name} failed: ${(error as Error).message}`, { cause: error })
      }
      applied.push(name)
    }
    return applied
  } finally {
    await client.end()
  }
}

async function ensureRole(client: pg.Client, name: string, options: string): Promise<void> {
  const exists = (await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [name])).rowCount
  if (!exists) await client.query(`CREATE ROLE ${client.escapeIdentifier(name)} ${options}`)
}

/** Drops and recreates the database named in the URL. For development and tests only. */
export async function recreate(adminUrl: string): Promise<void> {
  const url = new URL(adminUrl)
  const name = url.pathname.slice(1)
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to reset a production database')
  url.pathname = '/postgres'
  const client = new pg.Client({ connectionString: url.toString() })
  await client.connect()
  try {
    await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(name)} WITH (FORCE)`)
    await client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`)
  } finally {
    await client.end()
  }
}

/** Connection strings from the environment, falling back to the local development defaults. */
export function databaseUrls(database = 'partner_platform'): { admin: string; app: string } {
  const admin = process.env.DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/partner_platform'
  const app = process.env.DATABASE_URL ?? 'postgres://app_login:app_dev_password@localhost:5432/partner_platform'
  if (database === 'partner_platform') return { admin, app }
  const swap = (u: string) => { const x = new URL(u); x.pathname = `/${database}`; return x.toString() }
  return { admin: swap(admin), app: swap(app) }
}
