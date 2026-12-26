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

  it('US-245 gives people who already sell 30 days, and others none', async () => {
    const running = await h.product(), partner = await h.partnerFor(running.id)
    // Joined and approved ten days before the course came in.
    await sql(`UPDATE core.memberships SET joined_at = $2 WHERE org_id = $1`, [partner.id, new Date(h.now.getTime() - 10 * 86_400_000)])
    await sql(`UPDATE core.partnerships SET applied_at = $2 WHERE partner_org_id = $1`, [partner.id, new Date(h.now.getTime() - 10 * 86_400_000)])
    const deal = await h.deal(partner, running.id)
    const id = await course(running.id)
    await partner.ok('POST', '/partner/links', link(running.id))
    expect(await partner.no('POST', `/partner/courses/${id}/test`, { answers: [1] })).toMatch(/Finish every lesson/)
    const newcomer = await h.partnerFor(running.id)
    await sql(`UPDATE core.memberships SET joined_at = $2 WHERE org_id = $1`, [newcomer.id, new Date(h.now.getTime() + 1000)])
    expect(await newcomer.no('POST', '/partner/links', link(running.id))).toMatch(/Pass/)
    h.advance(25)
    await h.sweep()
    expect((await sql(`SELECT 1 FROM core.notifications WHERE org_id = $1 AND title LIKE 'Pass "Selling it" by%'`, [partner.id])).length).toBe(1)
    h.advance(6)
    // The deal that was already open carries on.
    await h.win(deal)
    expect(await partner.no('POST', '/partner/links', link(running.id))).toMatch(/Pass/)
    await pass(partner, id)
    await partner.ok('POST', '/partner/links', link(running.id))
    h.advance(366)
    expect(await partner.no('POST', '/partner/links', link(running.id))).toMatch(/Pass/)
    const [first] = await sql(`SELECT ref FROM core.course_results WHERE course_id = $1 AND passed`, [id])
    expect((await h.call('GET', `/public/certificates/${first!.ref}`)).body).toMatchObject({ valid: false, version: 1 })
    await pass(partner, id)
    await partner.ok('POST', '/partner/links', link(running.id))
  })

  it('US-240 refuses to publish or unmark a product without a course or a reason', async () => {
    await sql(`UPDATE core.settings SET value = 1 WHERE key = 'training_needs_course'`)
    const fields = { productType: 'saas', industries: ['Retail'], trainingRequired: false }
    expect(await h.admin.no('PUT', `/desk/products/${product.id}`, fields)).toMatch(/why/i)
    await h.admin.ok('PUT', `/desk/products/${product.id}`, { ...fields, trainingException: 'Sold with a demo by our own team' })
    await (await h.partnerFor(product.id)).ok('POST', '/partner/links', link(product.id))
    await sql(`UPDATE core.settings SET value = 0 WHERE key = 'training_needs_course'`)
  })

  it('US-241, US-243, US-246, US-248, US-252 and US-254 a colleague\'s pass does not count, and the commitment is signed by the person and the owner', async () => {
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

  it('US-250, US-253 and US-255 draws different questions, asks again after a change and reports what people miss', async () => {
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

  it('US-249 reminds before a certificate ends, once for each step', async () => {
    const p = await h.product(), partner = await h.partnerFor(p.id)
    await pass(partner, await course(p.id))
    h.advance(340)
    const told = async () => (await sql(`SELECT count(*)::int AS n FROM core.notifications WHERE org_id = $1 AND title LIKE 'Pass "Selling it" by%'`, [partner.id]))[0]!.n
    expect((await h.sweep()).failed).toEqual([])
    await h.sweep()
    expect(await told()).toBe(1)
  })

  it('US-242 guards posts, campaigns and handing over an enquiry, and keeps the credit of a shared link', async () => {
    const p = await h.product(), partner = await h.partnerFor(p.id)
    const code = (await partner.ok('POST', '/partner/links', link(p.id))).code
    const template = (await h.admin.ok('POST', '/desk/marketing/templates', { name: 'Card', format: 'square', layout: 'statement', colour: '#A31F2B', headline: 'Meet {product}', body: '{summary}', action: 'Ask', caption: 'Hello' })).id
    await course(p.id)
    const day = (n: number) => new Date(h.now.getTime() + n * 86_400_000).toISOString().slice(0, 10)
    await h.admin.ok('POST', '/desk/campaigns', { productId: p.id, title: 'Push', terms: 'New customers', startsOn: day(0), endsOn: day(30), needsApproval: true })
    const campaign = (await h.admin.ok('GET', '/desk/campaigns')).campaigns.find((c: Json) => c.title === 'Push').id
    expect(await partner.no('POST', '/partner/marketing/designs', { templateId: template, productId: p.id, campaign: 'Eid' })).toMatch(/Pass "Selling it" first/)
    expect(await partner.no('POST', `/partner/campaigns/${campaign}/join`)).toMatch(/Pass "Selling it" first/)
    const [{ slug }] = await sql(`SELECT slug FROM core.products WHERE id = $1`, [p.id]) as [{ slug: string }]
    const ask = (over: Json) => h.call('POST', '/public/enquiries', { product: slug, companyName: `Asker ${over.contactEmail}`, country: 'US', contactName: 'Ana', message: 'Tell me more', consent: true, ...over })
    expect((await ask({ contactEmail: 'ana@one.example', code })).status).toBe(201)
    const [mine] = await sql(`SELECT partner_org_id FROM core.enquiries WHERE contact_email = 'ana@one.example'`)
    expect(mine!.partner_org_id).toBe(partner.id)
    expect((await sql(`SELECT 1 FROM core.notifications WHERE title LIKE '%has not finished the training%'`)).length).toBeGreaterThan(0)
    expect((await ask({ contactEmail: 'ben@two.example' })).status).toBe(201)
    const [open] = await sql(`SELECT id FROM core.enquiries WHERE contact_email = 'ben@two.example'`)
    expect(await h.admin.no('POST', `/desk/enquiries/${open!.id}/partner`, { partnerOrgId: partner.id })).toMatch(/finished the training/)
  })

  it('US-244 and US-256 needs the general course for every product, and a course before a product is published', async () => {
    const p = await h.product(), partner = await h.partnerFor(p.id)
    const { id } = await h.admin.ok('POST', '/desk/courses', { title: 'Conduct and privacy', summary: 'For everyone', passBps: 10000, basic: true, lessons: [{ title: 'Honest claims', titleBn: 'সৎ দাবি', body: 'Short.' }], questions: [{ prompt: 'Ready?', promptBn: 'প্রস্তুত?', options: ['No', 'Yes'], optionsBn: ['না', 'হ্যাঁ'], answer: 1 }] })
    await h.admin.ok('POST', `/desk/courses/${id}/status`, { status: 'published' })
    expect(await partner.no('POST', '/partner/links', link(p.id))).toMatch(/Pass "Conduct and privacy" first/)
    expect((await partner.ok('GET', `/partner/courses/${id}/paper`))[0]).toMatchObject({ promptBn: 'প্রস্তুত?', optionsBn: ['না', 'হ্যাঁ'] })
    await pass(partner, id)
    await partner.ok('POST', '/partner/links', link(p.id))
    await h.admin.ok('POST', `/desk/courses/${id}/status`, { status: 'retired' })
    await sql(`UPDATE core.settings SET value = 1 WHERE key = 'training_needs_course'`)
    await expect(h.product()).rejects.toThrow(/Publish a course/)
    await sql(`UPDATE core.settings SET value = 0 WHERE key = 'training_needs_course'`)
  })

  it('US-251 moves a certificate with the person', async () => {
    const p = await h.product(), before = await h.partnerFor(p.id), after = await h.partnerFor(p.id)
    await pass(before, await course(p.id))
    const [{ user_id }] = await sql(`SELECT user_id FROM core.memberships WHERE org_id = $1`, [before.id]) as [{ user_id: string }]
    const counts = async (org: string) => (await sql(`SELECT 1 FROM core.certified WHERE user_id = $1 AND org_id = $2`, [user_id, org])).length
    expect([await counts(before.id), await counts(after.id)]).toEqual([1, 0])
    await sql(`UPDATE core.memberships SET org_id = $2, role = 'admin' WHERE user_id = $1`, [user_id, after.id])
    expect([await counts(before.id), await counts(after.id)]).toEqual([0, 1])
    expect((await sql(`SELECT 1 FROM core.missing_courses($1, $2, $3, $4)`, [user_id, after.id, p.id, h.now])).length).toBe(0)
  })
})
