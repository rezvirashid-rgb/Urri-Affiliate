import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Client, HIDDEN, Harness } from './harness.ts'

describe('searching and narrowing lists', () => {
  const h = new Harness()
  let mine: Client, other: Client, product: string, dealId: string
  beforeAll(async () => {
    await h.start('partner_platform_test_lists')
    product = (await h.product()).id
    mine = await h.partnerFor(product)
    other = await h.partnerFor(product)
    dealId = await h.deal(mine, product, { companyName: 'Alpha Traders' })
    await mine.ok('POST', '/partner/leads', h.lead(product, { companyName: 'Beta 100% Works' }))
    await other.ok('POST', '/partner/leads', h.lead(product, { companyName: 'Gamma Secret Ltd' }))
  })
  afterAll(() => h.stop())

  it('finds by name and by state, and takes what is typed literally', async () => {
    const names = async (query: string) => (await h.admin.ok('GET', `/desk/leads?${query}`)).map((l: { company_name: string }) => l.company_name).sort()
    expect(await names('q=alpha')).toEqual(['Alpha Traders'])
    expect(await names('status=submitted')).toEqual(['Beta 100% Works', 'Gamma Secret Ltd'])
    expect(await names('q=beta&status=accepted')).toEqual([])
    expect(await names('q=%25')).toEqual(['Beta 100% Works'])
    expect(await names('q=_')).toEqual([])
    expect(await names('page=2')).toEqual([])
    expect((await h.admin.ok('GET', '/desk/deals?q=alpha&status=open')).length).toBe(1)
    expect((await h.admin.ok('GET', '/desk/deals?status=won')).length).toBe(0)
    for (const list of ['quotes', 'demos']) expect((await h.admin.ok('GET', `/desk/${list}?q=nothing&status=sent`)).length).toBe(0)
    expect((await h.admin.ok('GET', '/desk/enquiries?q=nothing&status=waiting')).enquiries).toEqual([])
    expect((await h.admin.ok('GET', '/desk/tickets?q=nothing')).tickets).toEqual([])
  })

  it('lets a partner search only what is theirs, and never by the supplier', async () => {
    const found = async (who: Client, q: string) => (await who.ok('GET', `/partner/search?q=${encodeURIComponent(q)}`)).results as Array<{ what: string; title: string }>
    expect((await found(mine, 'alpha')).map((r) => r.what)).toEqual(expect.arrayContaining(['Referral', 'Deal']))
    expect(await found(mine, 'gamma')).toEqual([])
    expect(await found(other, 'alpha')).toEqual([])
    expect(await found(mine, HIDDEN.name)).toEqual([])
    expect(await found(mine, 'Orbit')).toEqual([])
    const all = JSON.stringify(await found(mine, 'Business'))
    expect(all).toContain('Product')
    expect(all).not.toContain('Orbit')
    expect(await found(mine, 'a')).toEqual([])
  })

  it('puts a task back that was marked done by mistake, only for the person who did it', async () => {
    await mine.ok('POST', '/account/tasks', { title: 'Call Alpha', dueAt: '2026-02-01T09:00:00Z', dealId })
    let page = await mine.ok('GET', '/partner/home')
    const task = page.tasks.find((t: { title: string }) => t.title === 'Call Alpha')
    await mine.ok('POST', `/account/tasks/${task.id}/done`, {})
    page = await mine.ok('GET', '/partner/home')
    expect(page.done.map((t: { title: string }) => t.title)).toEqual(['Call Alpha'])
    expect((await other.req('POST', `/account/tasks/${task.id}/reopen`)).status).toBe(404)
    await mine.ok('POST', `/account/tasks/${task.id}/reopen`)
    page = await mine.ok('GET', '/partner/home')
    expect(page.done).toEqual([])
    expect(page.tasks.map((t: { id: string }) => t.id)).toContain(task.id)
  })
})
