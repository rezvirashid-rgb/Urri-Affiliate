import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { type Client, Harness, type Json } from './harness.ts'

describe('qualify to sell', () => {
  const h = new Harness()
  let product: Json, old: Json, courseId: string
  const course = async (productId: string) => {
    const { id } = await h.admin.ok('POST', '/desk/courses', { productId, title: 'Selling it', summary: 'Basics', passBps: 10000, lessons: [{ title: 'What it does', body: 'Short.' }], questions: [{ prompt: 'Ready?', options: ['No', 'Yes'], answer: 1 }] })
    await h.admin.ok('POST', `/desk/courses/${id}/status`, { status: 'published' })
    return id as string
  }
  const pass = async (partner: Client, id: string) => {
    await partner.ok('POST', `/partner/courses/${id}/lessons`, { lesson: 0 })
    expect((await partner.ok('POST', `/partner/courses/${id}/test`, { answers: [1] })).passed).toBe(true)
  }
  beforeAll(async () => { await h.start('partner_platform_test_qualify'); product = await h.product() })
  afterAll(() => h.stop())
  // The database stamps who joined with the real time, so each test starts the service clock well before it.
  const start = new Date('2026-01-05T09:00:00Z')
  beforeEach(() => { h.now = new Date(start) })

  it('stops a new sale until the person has passed', async () => {
    const partner = await h.partnerFor(product.id)
    courseId = await course(product.id)
    for (const [path, body] of [['/partner/leads', h.lead(product.id)], ['/partner/links', { productId: product.id, campaign: 'Spring', headline: 'Hello' }]] as const)
      expect(await partner.no('POST', path, body)).toMatch(/Pass "Selling it" first/)
    await pass(partner, courseId)
    await partner.ok('POST', '/partner/links', { productId: product.id, campaign: 'Spring', headline: 'Hello' })
    await partner.ok('POST', '/partner/leads', h.lead(product.id))
  })

  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params))
  const link = (productId: string) => ({ productId, campaign: 'Autumn', headline: 'Hello' })

  it('gives people who already sell 30 days, and others none', async () => {
    const running = await h.product(), partner = await h.partnerFor(running.id)
    // Joined and approved ten days before the course came in.
    await sql(`UPDATE core.memberships SET joined_at = $2 WHERE org_id = $1`, [partner.id, new Date(h.now.getTime() - 10 * 86_400_000)])
    await sql(`UPDATE core.partnerships SET applied_at = $2 WHERE partner_org_id = $1`, [partner.id, new Date(h.now.getTime() - 10 * 86_400_000)])
    const id = await course(running.id)
    await partner.ok('POST', '/partner/links', link(running.id))
    const newcomer = await h.partnerFor(running.id)
    await sql(`UPDATE core.memberships SET joined_at = $2 WHERE org_id = $1`, [newcomer.id, new Date(h.now.getTime() + 1000)])
    expect(await newcomer.no('POST', '/partner/links', link(running.id))).toMatch(/Pass/)
    h.advance(31)
    expect(await partner.no('POST', '/partner/links', link(running.id))).toMatch(/Pass/)
    await pass(partner, id)
    await partner.ok('POST', '/partner/links', link(running.id))
    h.advance(366)
    expect(await partner.no('POST', '/partner/links', link(running.id))).toMatch(/Pass/)
  })

  it('refuses to publish or unmark a product without a course or a reason', async () => {
    await sql(`UPDATE core.settings SET value = 1 WHERE key = 'training_needs_course'`)
    const fields = { productType: 'saas', industries: ['Retail'], trainingRequired: false }
    expect(await h.admin.no('PUT', `/desk/products/${product.id}`, fields)).toMatch(/why/i)
    await h.admin.ok('PUT', `/desk/products/${product.id}`, { ...fields, trainingException: 'Sold with a demo by our own team' })
    await (await h.partnerFor(product.id)).ok('POST', '/partner/links', link(product.id))
    await sql(`UPDATE core.settings SET value = 0 WHERE key = 'training_needs_course'`)
  })

  it('a colleague\'s pass does not count, and the commitment is signed by the person and the owner', async () => {
    const p = await h.product(), owner = await h.partnerFor(p.id)
    const id = await course(p.id)
    const { link: invite } = await owner.ok('POST', '/account/team/invites', { email: 'seller@team.test', role: 'admin' })
    await h.call('POST', `/auth/invites/${invite.split('/').pop()}`, { name: 'Seller', password: 'test-password-1' })
    const mate = await h.login('seller@team.test')
    await sql(`UPDATE core.settings SET value = 1 WHERE key = 'commitment_needed'`)
    await pass(owner, id)
    expect(await mate.no('POST', '/partner/links', link(p.id))).toMatch(/Pass "Selling it" first/)
    await pass(mate, id)
    expect(await mate.no('POST', '/partner/links', link(p.id))).toMatch(/Sign the seller commitment/)
    await mate.ok('POST', '/partner/commitments', { productId: p.id, name: 'Seller', accept: true })
    expect(await mate.no('POST', '/partner/links', link(p.id))).toMatch(/owner/)
    await owner.ok('POST', '/partner/commitments', { productId: p.id, name: 'Owner', accept: true })
    await mate.ok('POST', '/partner/links', link(p.id))
    expect((await mate.ok('GET', '/partner/path')).find((x: Json) => x.id === p.id).step).toBe('sell')
    await expect(sql(`DELETE FROM core.commitments`)).rejects.toThrow(/permission/)

    // Assigned training shows as late until passed.
    const other = await course((await h.product()).id)
    const [{ user_id }] = await sql(`SELECT user_id FROM core.memberships m JOIN core.users u ON u.id = m.user_id WHERE u.email = 'seller@team.test'`) as [{ user_id: string }]
    await owner.ok('POST', '/partner/assignments', { courseId: other, userId: user_id, dueOn: h.now.toISOString().slice(0, 10) })
    h.advance(2)
    expect((await owner.ok('GET', '/partner/assignments')).list[0]).toMatchObject({ person: 'Seller', late: true })
    await sql(`UPDATE core.settings SET value = 0 WHERE key = 'commitment_needed'`)

    // Withdrawn, then allowed for a while with a reason, and checkable by code.
    const [result] = await sql(`SELECT id, ref FROM core.course_results WHERE user_id = $1 AND course_id = $2 AND passed`, [user_id, id]) as [{ id: string; ref: string }]
    expect((await h.call('GET', `/public/certificates/${result.ref}`)).body.valid).toBe(true)
    await h.admin.ok('POST', `/desk/qualification/${result.id}/withdraw`, { reason: 'Misleading claim' })
    expect((await h.call('GET', `/public/certificates/${result.ref}`)).body.valid).toBe(false)
    expect(await mate.no('POST', '/partner/links', link(p.id))).toMatch(/Pass/)
    await h.admin.ok('POST', '/desk/qualification/exceptions', { userId: user_id, courseId: id, days: 14, reason: 'Appeal open' })
    await mate.ok('POST', '/partner/links', link(p.id))
    expect((await h.admin.ok('GET', '/desk/qualification')).exceptions[0].reason).toBe('Appeal open')
  })

  it('draws different questions, asks again after a change and reports what people miss', async () => {
    const p = await h.product(), partner = await h.partnerFor(p.id)
    const questions = Array.from({ length: 6 }, (_, i) => ({ prompt: `Question ${i}`, options: ['No', 'Yes'], answer: 1 }))
    const body = { productId: p.id, title: 'Drawn', summary: 'x', passBps: 5000, lessons: [{ title: 'L', body: 'B' }], questions, ask: 3 }
    const { id } = await h.admin.ok('POST', '/desk/courses', body)
    await h.admin.ok('POST', `/desk/courses/${id}/status`, { status: 'published' })
    await partner.ok('POST', `/partner/courses/${id}/lessons`, { lesson: 0 })
    const seen = new Set<string>()
    for (let i = 0; i < 3; i++) {
      const paper = await partner.ok('GET', `/partner/courses/${id}/paper`)
      expect(paper).toHaveLength(3)
      expect(JSON.stringify(paper)).not.toContain('answer')
      seen.add(paper.map((q: Json) => q.prompt).join())
      await partner.ok('POST', `/partner/courses/${id}/test`, { answers: [0, 0, 0] })
      h.advance(1.1)
    }
    expect(seen.size).toBeGreaterThan(1)
    expect((await partner.ok('POST', `/partner/courses/${id}/test`, { answers: [1, 1, 1] })).passed).toBe(true)
    await partner.ok('POST', '/partner/links', link(p.id))
    await h.admin.ok('POST', '/desk/courses', { ...body, id, again: new Date(h.now.getTime() + 5 * 86_400_000).toISOString().slice(0, 10) })
    await partner.ok('POST', '/partner/links', link(p.id))
    h.advance(6)
    expect(await partner.no('POST', '/partner/links', link(p.id))).toMatch(/Pass "Drawn"/)
    const report = await h.admin.ok('GET', `/desk/training-report?product=${p.id}`)
    expect(report.products[0].certified).toBe(1)
  })

  it('reminds before a certificate ends, once for each step', async () => {
    const p = await h.product(), partner = await h.partnerFor(p.id)
    await pass(partner, await course(p.id))
    h.advance(340)
    const told = async () => (await sql(`SELECT count(*)::int AS n FROM core.notifications WHERE org_id = $1 AND title LIKE 'Pass "Selling it" by%'`, [partner.id]))[0]!.n
    expect((await h.sweep()).failed).toEqual([])
    await h.sweep()
    expect(await told()).toBe(1)
  })
})
