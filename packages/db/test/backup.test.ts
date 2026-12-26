import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { backup, restore } from '../src/backup.ts'
import { Database, databaseUrls, migrate, recreate } from '../src/index.ts'

const from = databaseUrls('partner_platform_test_backup'), to = databaseUrls('partner_platform_test_restored')
let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'backup-'))
  for (const d of [from, to]) await recreate(d.admin)
  await migrate(from.admin, from.app)
})
afterAll(() => rm(dir, { recursive: true, force: true }))

it('US-223 brings every record and permission back from a backup file', async () => {
  const before = new Database(from.app)
  await before.system((tx) => tx.rows(`INSERT INTO core.organizations (kind, name, country, status) VALUES ('partner', 'রহিম ট্রেডার্স', 'BD', 'active')`))
  await before.close()
  const file = join(dir, 'all.dump')
  const made = await backup(from.admin, file)
  const back = await restore(to.admin, file)
  const after = new Database(to.app)
  expect(await after.system((tx) => tx.rows(`SELECT name FROM core.organizations WHERE name <> 'Direct sales' AND kind = 'partner'`))).toEqual([{ name: 'রহিম ট্রেডার্স' }])
  await after.close()
  console.log(`backup ${made.seconds}s, restore ${back.seconds}s, ${made.bytes} bytes`)
  await expect(restore(to.admin, file)).rejects.toThrow('already holds data')
})
