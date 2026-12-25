import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, Harness, type Json } from './harness.ts'

const h = new Harness()
const PNG = { label: 'logo.png', mime: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' }
const template = (over: Json = {}) => ({ name: 'Launch', format: 'square', layout: 'statement', colour: '#A31F2B', headline: 'Meet {product}', body: '{summary}', action: 'Ask for a demo', caption: 'Say hello to {product}', ...over })
let product: string, other: string, partner: Client & { id: string }, stranger: Client & { id: string }
beforeAll(async () => {
  await h.start('partner_platform_test_marketing')
  product = (await h.product()).id; other = (await h.product()).id
  partner = await h.partnerFor(product); stranger = await h.partnerFor(other)
})
afterAll(() => h.stop())
const make = async (over: Json = {}) => (await h.admin.ok('POST', '/desk/marketing/templates', template(over))).id as string

describe('marketing', () => {
  it('a template cannot name a hidden supplier, and needs a real picture', async () => {
    expect(await h.admin.no('POST', '/desk/marketing/templates', template({ headline: 'By Orbit Systems' }))).toMatch(/reveal/)
    expect(await h.admin.no('POST', '/desk/marketing/templates', template({ productId: product, caption: 'From Orbit Systems' }))).toMatch(/reveal/)
    expect(await h.admin.no('POST', '/desk/marketing/templates', template({ picture: { ...PNG, data: 'aGVsbG8=' } }))).toMatch(/PNG/)
    expect(await h.admin.no('POST', '/desk/marketing/templates', template({ colour: 'red' }))).toMatch(/colour/)
  })
  it('partners see templates for what they sell, and only the platform makes them', async () => {
    const [all, mine, hidden] = [await make(), await make({ productId: product, name: 'Mine' }), await make({ productId: other, name: 'Not mine' })]
    const seen = (await partner.ok('GET', '/partner/marketing')).templates.map((t: Json) => t.id)
    expect(seen).toEqual(expect.arrayContaining([all, mine])); expect(seen).not.toContain(hidden)
    expect((await partner.req('POST', '/desk/marketing/templates', template())).status).toBe(403)
    expect((await partner.req('POST', '/partner/marketing/designs', { templateId: hidden, campaign: 'x' })).status).toBe(404)
    expect(await partner.no('POST', '/partner/marketing/designs', { templateId: all, campaign: 'x' })).toMatch(/Choose a product/)
    expect(await partner.no('POST', '/partner/marketing/designs', { templateId: all, productId: other, campaign: 'x' })).toMatch(/sell|approved/i)
  })
  it('a piece gets its own link, counts what it brings, and stays private to its partner', async () => {
    const { id } = await partner.ok('POST', '/partner/marketing/designs', { templateId: await make(), productId: product, campaign: 'Eid offer' })
    const { design } = await partner.ok('GET', `/partner/marketing/designs/${id}`)
    expect(design.headline).toMatch(/^Meet /); expect(design.headline + design.body + design.caption).not.toContain('{')
    expect((await stranger.req('GET', `/partner/marketing/designs/${id}`)).status).toBe(404)
    const edit = { headline: 'Stock counts that add up', format: 'story', coBranded: true }
    expect((await stranger.req('PUT', `/partner/marketing/designs/${id}`, edit)).status).toBe(404)
    expect(await partner.no('PUT', `/partner/marketing/designs/${id}`, { ...edit, caption: 'Made by Orbit Systems' })).toMatch(/only the product name/)
    await partner.ok('PUT', `/partner/marketing/designs/${id}`, edit)
    const page = (await h.call('GET', `/public/links/${design.code}`)).body
    expect(page.page.headline).toBe(edit.headline)
    await h.call('POST', '/public/enquiries', { product: page.product.slug, code: design.code, companyName: 'Ed', country: 'US', contactName: 'Ed', contactEmail: 'ed@x.test', message: 'Hi', consent: true })
    expect((await partner.ok('GET', `/partner/marketing/designs/${id}`)).design).toMatchObject({ visits: 1, enquiries: 1, won: 0, format: 'story' })
    expect((await h.admin.ok('GET', '/desk/marketing')).campaigns.find((c: Json) => c.code === design.code)).toMatchObject({ campaign: 'Eid offer', visits: 1, enquiries: 1 })
  })
  it('each side keeps its own logo, and pictures open only for those who may use them', async () => {
    await h.admin.ok('PUT', '/desk/marketing/brand', { colour: '#112233', logo: PNG })
    await partner.ok('PUT', '/partner/marketing/brand', { colour: '#445566', contact: 'Call 555 0100', logo: PNG })
    const brands = (await partner.ok('GET', '/partner/marketing')).brands, own = brands.find((b: Json) => b.mine), desk = brands.find((b: Json) => !b.mine)
    expect(own).toMatchObject({ colour: '#445566', contact: 'Call 555 0100' })
    const status = async (who: Client, id: string) => (await who.req('GET', `/partner/marketing/files/${id}`)).status
    expect([await status(partner, own.logo_file_id), await status(partner, desk.logo_file_id), await status(stranger, own.logo_file_id), await status(stranger, desk.logo_file_id)]).toEqual([200, 200, 404, 200])
    // Saving again without a new file keeps the logo.
    await partner.ok('PUT', '/partner/marketing/brand', { colour: '#445566' })
    expect((await partner.ok('GET', '/partner/marketing')).brands.find((b: Json) => b.mine).logo_file_id).toBe(own.logo_file_id)
    await partner.ok('PUT', '/partner/marketing/brand', { colour: '#445566', noLogo: true })
    expect((await partner.ok('GET', '/partner/marketing')).brands.find((b: Json) => b.mine).logo_file_id).toBeNull()
  })
  it('a retired template is gone from the shelf, but finished pieces stay', async () => {
    const id = await make({ name: 'Old' }), piece = await partner.ok('POST', '/partner/marketing/designs', { templateId: id, productId: product, campaign: 'Old one' })
    await h.admin.ok('DELETE', `/desk/marketing/templates/${id}`)
    expect((await partner.ok('GET', '/partner/marketing')).templates.map((t: Json) => t.id)).not.toContain(id)
    expect((await partner.req('GET', `/partner/marketing/designs/${piece.id}`)).status).toBe(200)
  })
  it('the library finds material, courses and templates by word, product and type', async () => {
    await h.admin.ok('POST', `/desk/products/${product}/content`, { kind: 'script', title: 'First call, 100% honest', body: 'Ask about barcodes' })
    const find = async (who: Client, q: string) => (await who.ok('GET', `/partner/library?${q}`)).items.map((i: Json) => i.title)
    expect(await find(partner, 'q=BARCODES')).toEqual(['First call, 100% honest'])
    expect(await find(partner, 'q=100%25')).toEqual(['First call, 100% honest'])
    expect(await find(partner, 'q=%25%25')).toEqual([])
    expect(await find(partner, `product=${product}&kind=script`)).toEqual(['First call, 100% honest'])
    expect((await find(partner, 'kind=template')).length).toBeGreaterThan(0)
    // Scripts are for partners who sell the product.
    expect(await find(stranger, 'q=barcodes')).toEqual([])
  })
})
