import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Harness, type Json } from './harness.ts'

/** Stories a browser cannot show, such as those that need days to pass. Each is named by its number. */
const h = new Harness()
beforeAll(async () => { await h.start('stories') })
afterAll(async () => { await h.stop() })
const day = (n: number) => new Date(h.now.getTime() + n * 86_400_000).toISOString().slice(0, 10)

describe('accounts over time', () => {
  it('US-019 reminds an organization before a verification document runs out', async () => {
    const owner = await h.partnerFor((await h.product()).id)
    await owner.ok('POST', '/account/verification', { label: 'Trade licence', mime: 'application/pdf', data: Buffer.from('%PDF-1.4').toString('base64'), expiresOn: day(45) })
    const told = async () => (await owner.ok('GET', '/auth/notifications')).filter((n: Json) => /trade licence/i.test(n.title))
    await h.sweep()
    expect(await told()).toEqual([])
    await h.advance(20)
    await h.sweep()
    expect(await told()).toHaveLength(1)
    await h.sweep()
    expect(await told()).toHaveLength(1)
  })
})

describe('campaigns over time', () => {
  it('US-050 tells sellers before a campaign ends', async () => {
    const { id: product } = await h.product()
    const partner = await h.partnerFor(product)
    await h.admin.ok('POST', '/desk/campaigns', { productId: product, title: 'Closing soon', terms: 'Terms', startsOn: day(0), endsOn: day(10) })
    const told = async () => (await partner.ok('GET', '/auth/notifications')).filter((n: Json) => /Closing soon.*(ends|end)/i.test(n.title))
    await h.advance(8)
    await h.sweep()
    expect(await told()).toHaveLength(1)
  })
})
