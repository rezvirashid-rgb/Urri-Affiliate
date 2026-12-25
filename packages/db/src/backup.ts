import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { promisify } from 'node:util'
import pg from 'pg'

const run = promisify(execFile)
/** The password goes through the environment, so it does not show in the list of running programs. */
function target(url: string): { url: string; env: NodeJS.ProcessEnv } {
  const u = new URL(url), env = { ...process.env, PGPASSWORD: decodeURIComponent(u.password) }
  u.password = ''
  return { url: u.toString(), env }
}

/** Writes the whole database to one file. */
export async function backup(adminUrl: string, file: string): Promise<{ bytes: number; seconds: number }> {
  const started = Date.now(), t = target(adminUrl)
  await run('pg_dump', ['--format=custom', '--file', file, `--dbname=${t.url}`], { env: t.env })
  return { bytes: (await stat(file)).size, seconds: (Date.now() - started) / 1000 }
}

/** Loads a backup into an empty database. It stops at the first error, and refuses a database that already holds data. */
export async function restore(adminUrl: string, file: string): Promise<{ seconds: number }> {
  const started = Date.now(), t = target(adminUrl)
  const client = new pg.Client({ connectionString: adminUrl })
  await client.connect()
  try {
    if ((await client.query(`SELECT 1 FROM pg_namespace WHERE nspname = 'core'`)).rowCount) throw new Error('This database already holds data. Restore into an empty one.')
    // Permissions in the backup name these roles, which belong to the server and not to one database.
    for (const role of ['app_system', 'app_partner', 'app_supplier', 'app_customer']) if (!(await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])).rowCount) await client.query(`CREATE ROLE ${role} NOLOGIN`)
  } finally {
    await client.end()
  }
  await run('pg_restore', ['--exit-on-error', '--single-transaction', `--dbname=${t.url}`, file], { env: t.env })
  return { seconds: (Date.now() - started) / 1000 }
}
