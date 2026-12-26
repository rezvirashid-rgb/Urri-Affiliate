import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Harness, PASSWORD } from './harness.ts'

const h = new Harness()
beforeAll(async () => { await h.start('community') })
afterAll(async () => { await h.stop() })

describe('help centre community', () => {
  it('US-260 and US-261 keeps each side to its own board, holds contact details and marks the answer', async () => {
    const product = await h.product()
    const asker = await h.partnerFor(product.id), other = await h.partnerFor(product.id)
    const signUp = await h.call('POST', '/auth/register', { kind: 'customer', acceptTerms: true, orgName: 'Lotus Cafes', country: 'BD', name: 'Hana Rahman', email: 'hana@community.test', password: PASSWORD })
    expect(signUp.status, signUp.text).toBe(201)
    const { token } = signUp.body

    const q = await asker.ok('POST', '/community', { title: 'How do you start a talk?', body: 'What works for you?' })
    expect(q.status).toBe('shown')
    expect((await other.ok('GET', '/community')).questions).toMatchObject([{ id: q.id, mine: false, answers: 0 }])
    // A customer neither lists, reads nor answers what partners ask.
    const mine = await h.call('GET', '/community', undefined, token)
    expect(mine.status).toBe(200)
    expect(mine.body.questions).toEqual([])
    expect((await h.call('GET', `/community/${q.id}`, undefined, token)).status).toBe(404)
    expect((await h.call('POST', `/community/${q.id}/answers`, { body: 'Hello' }, token)).status).toBe(404)

    const answer = await other.ok('POST', `/community/${q.id}/answers`, { body: 'I ask how they close their cash.' })
    expect((await asker.ok('GET', '/auth/notifications')).some((n: { title: string }) => n.title.startsWith('New answer'))).toBe(true)
    expect((await other.req('POST', `/community/${q.id}/accept`, { answerId: answer.id })).status).toBe(422)
    await asker.ok('POST', `/community/${q.id}/accept`, { answerId: answer.id })
    const seen = await other.ok('GET', `/community/${q.id}`)
    expect(seen.question.accepted_id).toBe(answer.id)
    // Only a first name is shown, and nothing that identifies the account.
    expect(seen.answers[0]).not.toHaveProperty('user_id')
    expect(seen.answers[0]).not.toHaveProperty('org_id')

    const held = await asker.ok('POST', '/community', { title: 'Call me', body: 'My number is 01712 345678.' })
    expect(held.status).toBe('held')
    expect((await other.ok('GET', '/community')).questions.map((x: { id: string }) => x.id)).toEqual([q.id])
    expect((await asker.ok('GET', '/community')).questions.map((x: { id: string }) => x.id)).toContain(held.id)
    expect((await other.req('PUT', `/community/${held.id}/status`, { status: 'shown' })).status).toBe(403)
    await h.admin.ok('PUT', `/community/${held.id}/status`, { status: 'shown' })
    expect((await other.ok('GET', '/community')).questions.map((x: { id: string }) => x.id)).toContain(held.id)
    await h.admin.ok('PUT', `/community/${held.id}/status`, { status: 'removed' })
    expect((await asker.req('GET', `/community/${held.id}`)).status).toBe(404)

    // Common questions come in the reader's own set, and visitors get the customer ones.
    const partnerFaq = (await asker.ok('GET', '/community/faq')).articles
    expect(partnerFaq.length).toBeGreaterThan(5)
    expect(partnerFaq.every((a: { audience: string }) => a.audience !== 'customer')).toBe(true)
    expect((await h.call('GET', '/public/faq')).body.articles.some((a: { title: string }) => a.title === 'How do I pay an invoice?')).toBe(true)
  })
})
