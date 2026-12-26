import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, Harness } from './harness.ts'

describe('the home pages and reports', () => {
  const h = new Harness()
  let partner: Client, product: string
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params)) as Promise<any[]>
  const sell = async () => { const { customerToken } = await h.win(await h.deal(partner, product)); await h.pay(customerToken) }
  const home = async () => (await h.admin.ok('GET', '/desk/home')).board
  beforeAll(async () => {
    await h.start('partner_platform_test_dashboard')
    product = (await h.product()).id
    partner = await h.partnerFor(product)
    await sell() // 5 January
    await h.advance(31.1) // 5 February, a little later in the day
    await sell()
    await sell()
  })
  afterAll(() => h.stop())

  it('sets this month against the same days of the last, with the sums of the records', async () => {
    const board = await home()
    const [paid] = await sql(`SELECT sum(base_minor)::text AS amount FROM core.invoices WHERE paid_at >= '2026-02-01'`)
    expect(board.current.sales).toEqual([{ currency: 'USD', amount: paid.amount }])
    const [margin] = await sql(`SELECT (-sum(l.amount_minor))::text AS amount FROM core.ledger_entries l JOIN core.ledger_transactions t ON t.id = l.transaction_id WHERE l.account = 'platform_margin' AND t.posted_at >= '2026-02-01'`)
    expect(board.current.margin).toEqual([{ currency: 'USD', amount: margin.amount }])
    expect(board.current.won).toBe(2)
    expect(board.before.won).toBe(1)
    expect(board.current.leads).toBe(2)
    expect(BigInt(board.current.sales[0].amount)).toBe(2n * BigInt(board.before.sales[0].amount))
  })

  it('lets admin and finance set a target, and says when the month is likely to miss it', async () => {
    await h.admin.ok('PUT', '/desk/targets', { metric: 'won', target: '50' })
    await h.admin.ok('PUT', '/desk/targets', { metric: 'sales', currency: 'usd', target: '900000' })
    expect(await h.admin.no('PUT', '/desk/targets', { metric: 'sales', target: '10' })).toBe('Choose a currency')
    expect(await h.admin.no('PUT', '/desk/targets', { metric: 'won', target: '2.5' })).toBe('Give a whole number of deals')
    expect((await h.admin.req('PUT', '/desk/targets', { metric: 'won', target: '1' })).status).toBe(204)
    await h.admin.ok('PUT', '/desk/targets', { metric: 'won', target: '50' })
    await h.advance(2) // past the first week, so the pace can be judged
    const board = await home()
    expect(board.targets).toEqual([{ metric: 'sales', currency: 'USD', target: '90000000' }, { metric: 'won', currency: '', target: '50' }])
    expect(board.insights.map((i: { key: string }) => i.key)).toEqual(expect.arrayContaining(['pace-won-', 'pace-sales-USD']))
    await h.admin.ok('PUT', '/desk/targets', { metric: 'sales', currency: 'USD', target: '' })
    expect((await home()).targets).toHaveLength(1)
    expect(await sql(`SELECT 1 FROM core.domain_events WHERE type = 'target.set'`)).not.toHaveLength(0)
  })

  it('shows money and money targets only to those who handle money', async () => {
    await h.admin.ok('PUT', '/desk/targets', { metric: 'sales', currency: 'USD', target: '900000' })
    await sql(`UPDATE core.memberships SET role = 'sales' WHERE user_id = (SELECT id FROM core.users WHERE email = 'admin@platform.test')`)
    const board = await home()
    expect(board.money).toBe(false)
    expect([board.current.sales, board.current.margin, board.trend]).toEqual([[], [], []])
    expect(board.targets.map((t: { metric: string }) => t.metric)).toEqual(['won'])
    expect(JSON.stringify(board.insights)).not.toContain('USD')
    expect((await h.admin.req('PUT', '/desk/targets', { metric: 'won', target: '1' })).status).toBe(403)
    await sql(`UPDATE core.memberships SET role = 'admin' WHERE user_id = (SELECT id FROM core.users WHERE email = 'admin@platform.test')`)
  })

  it('covers the chosen dates in the report and compares them with the dates before', async () => {
    const report = await h.admin.ok('GET', '/insights?from=2026-02-01&to=2026-02-28')
    expect(report.period).toMatchObject({ from: '2026-02-01', chosen: true, now: { won: 2, leads: 2 } })
    expect(report.funnel).toMatchObject({ leads: 2, won: 2 })
    expect(report.sales.map((s: { month: string }) => s.month)).toEqual(['2026-02'])
    const all = await h.admin.ok('GET', '/insights')
    expect(all.funnel).toMatchObject({ leads: 3, won: 3 })
    expect(all.period.chosen).toBe(false)
  })

  it('gives a partner this month against the last, and lets one person put a notice away', async () => {
    await h.admin.ok('POST', '/desk/announcements', { title: 'New price list', body: 'From March.', audience: 'all', startsOn: '2026-02-01', endsOn: '2026-03-01' })
    let page = await partner.ok('GET', '/partner/home')
    expect(page.month.referrals).toEqual({ now: 2, before: 1 })
    expect(page.month.quarter).toMatchObject({ referrals: 3, won: 3, referrals_before: 0 })
    expect(BigInt(page.month.earned[0].now)).toBe(2n * BigInt(page.month.earned[0].before))
    const [notice] = page.announcements
    expect(notice.dismissed).toBe(false)
    await partner.ok('POST', `/partner/announcements/${notice.id}/dismiss`, { on: true })
    page = await partner.ok('GET', '/partner/home')
    expect(page.announcements[0]).toMatchObject({ title: 'New price list', dismissed: true })
    await partner.ok('POST', `/partner/announcements/${notice.id}/dismiss`, { on: false })
    expect((await partner.ok('GET', '/partner/home')).announcements[0].dismissed).toBe(false)
    await h.checkBooks()
  })
})
