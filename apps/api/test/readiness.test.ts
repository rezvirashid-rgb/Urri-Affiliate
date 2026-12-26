import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Harness, type Json } from './harness.ts'

const h = new Harness()
beforeAll(() => h.start('partner_platform_test_readiness'))
afterAll(() => h.stop())

describe('ready to run', () => {
  it('US-218 a query that runs too long is stopped', async () => {
    expect(await h.db.system((tx) => tx.row('SHOW statement_timeout'))).toEqual({ statement_timeout: '20s' })
  })

  // A small check only. The real load test is `pnpm load`, run by hand against a running platform.
  it('US-221 many visitors at once all get an answer', async () => {
    await h.product()
    const answers = await Promise.all(Array.from({ length: 80 }, () => h.call('GET', '/public/products')))
    expect(answers.map((a) => a.status).filter((s) => s !== 200)).toEqual([])
  })

  it('US-227 a partner in a pilot can send feedback to the team', async () => {
    const partner = await h.org('partner')
    await partner.ok('POST', '/account/tickets', { kind: 'other', subject: 'Pilot feedback', body: 'The first sale took two days.', priority: 'normal' })
    expect(JSON.stringify(await partner.ok('GET', '/account/tickets'))).toContain('Pilot feedback')
  })

  it('US-247 library material can be a lesson, and the test waits until lessons are read', async () => {
    const { id: product } = await h.product(), partner = await h.partnerFor(product)
    const { id: item } = await h.admin.ok('POST', `/desk/products/${product}/content`, { kind: 'video', title: 'Watch first', link: 'https://video.example/first' })
    const { id } = await h.admin.ok('POST', '/desk/courses', { productId: product, title: 'With a video', summary: 'Watch and read', passBps: 10000,
      lessons: [{ title: 'The video', body: 'Watch it.', contentId: item }], questions: [{ prompt: 'Watched?', options: ['No', 'Yes'], answer: 1 }] })
    await h.admin.ok('POST', `/desk/courses/${id}/status`, { status: 'published' })
    expect(await partner.no('POST', `/partner/courses/${id}/test`, { answers: [1] })).toMatch(/Finish every lesson/)
    await partner.ok('POST', `/partner/courses/${id}/lessons`, { lesson: 0 })
    expect((await partner.ok('POST', `/partner/courses/${id}/test`, { answers: [1] })).passed).toBe(true)
  })

  it('US-262 the team adds, changes and removes a common answer with its topic', async () => {
    const partner = await h.org('partner'), answer = { topic: 'Getting paid', title: 'When does the zebra payment arrive?', body: 'On the fifth.', audience: 'partner' }
    const find = async () => (await partner.ok('GET', '/help?q=zebra+payment')) as Json
    await h.admin.ok('POST', '/desk/help-articles', answer)
    expect(JSON.stringify(await find())).toContain('On the fifth.')
    const { id } = (await h.admin.ok('GET', '/desk/help-articles')).articles.find((a: Json) => a.title === answer.title)
    await h.admin.ok('PUT', `/desk/help-articles/${id}`, { ...answer, topic: 'Payouts', body: 'On the seventh.' })
    expect(JSON.stringify(await find())).toContain('On the seventh.')
    expect((await h.admin.ok('GET', '/desk/help-articles')).articles.find((a: Json) => a.id === id).topic).toBe('Payouts')
    await h.admin.ok('DELETE', `/desk/help-articles/${id}`)
    expect(JSON.stringify(await find())).not.toContain('seventh')
  })
})
