import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Harness } from './harness.ts'

describe('reports by email', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params)) as Promise<any[]>
  beforeAll(() => h.start('partner_platform_test_reports'))
  afterAll(() => h.stop())

  it('US-231 sends the chosen report on time and stops from the email', async () => {
    const partner = await h.partnerFor((await h.product()).id)
    await partner.ok('POST', '/reports', { report: 'earnings', every: 'week' })
    const sent = () => sql(`SELECT body FROM core.outbox WHERE subject LIKE 'earnings report%'`)
    await h.sweep()
    expect(await sent()).toHaveLength(0)
    await h.advance(8)
    await h.sweep()
    await h.sweep()
    const [mail] = await sent()
    expect(await sent()).toHaveLength(1)
    expect(mail.body).toContain('/download/insights/export/earnings?from=')
    const token = /reports\/stop\/([\w-]+)/.exec(mail.body)![1]
    expect((await h.call('POST', `/public/report-stop/${token}`)).status).toBe(204)
    expect(await sql(`SELECT 1 FROM core.report_emails`)).toHaveLength(0)
  })
})
