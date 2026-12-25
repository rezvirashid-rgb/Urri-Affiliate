import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Harness, type Json } from './harness.ts'

describe('joining', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params))
  const company = { accountType: 'organization', legalName: 'Twin Trading Ltd', representativeName: 'R', representativeRole: 'Director', acceptTerms: true }
  beforeAll(async () => { await h.start('partner_platform_test_joining') })
  afterAll(() => h.stop())

  it('keeps a sign-up to finish on another device, without the password', async () => {
    expect((await h.call('POST', '/auth/register/drafts', { email: 'later@one.example', data: { name: 'Lee', password: 'secret-secret', step: '1' } })).status).toBe(204)
    const [mail] = await sql(`SELECT body FROM core.outbox WHERE recipient = 'later@one.example'`)
    const token = /resume=([\w-]+)/.exec(mail!.body)![1]
    expect((await h.call('GET', `/auth/register/drafts/${token}`)).body).toEqual({ name: 'Lee', step: '1' })
    h.advance(8)
    expect((await h.call('GET', `/auth/register/drafts/${token}`)).status).toBe(404)
  })

  it('lists what is still missing and empties as it is filled in', async () => {
    const partner = await h.org('partner')
    const before = (await partner.ok('GET', '/account/progress')).missing
    expect(before).toContain('About you')
    await partner.ok('PUT', '/account', { about: 'ERP advisor', industries: ['Retail'], segments: [], coverage: ['BD'], publicProfile: false })
    const after = (await partner.ok('GET', '/account/progress')).missing
    expect(after).not.toContain('About you')
    expect(after).not.toContain('Countries you cover')
  })

  it('asks again when the terms change and keeps both acceptances', async () => {
    const partner = await h.org('partner', { acceptTerms: true })
    expect((await partner.ok('GET', '/account/terms')).due).toBe(false)
    await h.admin.ok('PUT', '/desk/settings', { key: 'terms_version', value: 2 })
    expect((await partner.ok('GET', '/account/terms')).due).toBe(true)
    await partner.ok('POST', '/account/terms', { accept: true })
    expect((await partner.ok('GET', '/account/terms')).due).toBe(false)
    expect((await sql(`SELECT version FROM core.terms_acceptances WHERE org_id = $1 ORDER BY version`, [partner.id])).map((r) => r.version)).toEqual([1, 2])
  })

  it('flags a second account with the same legal name, and decides ownership on its own', async () => {
    const first = await h.org('partner', { ...company, orgName: 'Twin One' })
    const second = await h.org('partner', { ...company, orgName: 'Twin Two' })
    const listed = (await h.admin.ok('GET', '/desk/approvals')).organizations.find((o: Json) => o.id === second.id)
    expect(listed.same_name).toBeTruthy()
    expect((await first.ok('GET', '/account/progress')).ownership).toBe('pending')
    await h.admin.ok('POST', `/desk/organizations/${first.id}/ownership`, { status: 'rejected', note: 'Send the registration' })
    expect(await first.ok('GET', '/account/progress')).toMatchObject({ ownership: 'rejected', ownershipNote: 'Send the registration' })
  })

  it('needs an end date for a trade licence, and warns from it', async () => {
    const partner = await h.org('partner')
    const file = { name: 'licence.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4 test').toString('base64') }
    expect(await partner.no('POST', '/account/verification', { label: 'Trade licence', ...file })).toMatch(/date/)
  })
})
