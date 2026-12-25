import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { QuotesService } from '../src/billing/quotes.service.ts'
import { OutboxService } from '../src/outbox/outbox.service.ts'
import { Harness } from './harness.ts'

const h = new Harness()
beforeAll(async () => { await h.start('partner_platform_test_operations') }, 120_000)
afterAll(() => h.stop())
const desk = (sql: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(sql, params))

describe('timed jobs', () => {
  it('a failing job leaves the others finished, asks for help once and recovers', async () => {
    const quotes = h.app.get(QuotesService), real = quotes.expire.bind(quotes)
    quotes.expire = async () => { throw new Error('broken on purpose') }
    for (let i = 0; i < 4; i++) expect((await h.sweep()).failed).toEqual(['quotes'])
    expect((await desk(`SELECT count(*)::int AS n FROM core.job_runs WHERE last_ok IS NOT NULL`))[0]!.n).toBeGreaterThan(10)
    expect(await desk(`SELECT title FROM core.tasks WHERE kind = 'system' AND status = 'open'`)).toEqual([{ title: 'The "quotes" job keeps failing' }])
    expect((await h.call('GET', '/health')).status).toBe(503)
    expect((await h.admin.ok('GET', '/desk/jobs'))[0]).toMatchObject({ name: 'quotes', failures: 4 })

    quotes.expire = real
    expect((await h.sweep()).failed).toEqual([])
    expect(await desk(`SELECT 1 FROM core.tasks WHERE kind = 'system' AND status = 'open'`)).toEqual([])
    expect((await h.call('GET', '/health')).status).toBe(200)
  })

  it('a message that finally fails becomes a task, and retrying closes it', async () => {
    const [m] = await desk(`INSERT INTO core.outbox (channel, recipient, subject, body, attempts) VALUES ('webhook', 'https://127.0.0.1/x', 'test', '{}', 5) RETURNING id`)
    await h.app.get(OutboxService).deliver()
    expect(await desk(`SELECT title FROM core.tasks WHERE kind = 'system' AND status = 'open'`)).toHaveLength(1)
    await h.admin.ok('POST', `/desk/outbox/${m!.id}/retry`)
    expect(await desk(`SELECT 1 FROM core.tasks WHERE kind = 'system' AND status = 'open'`)).toEqual([])
  })
})
