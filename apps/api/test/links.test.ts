import { createHash, generateKeyPairSync } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { signatureState } from '../src/files/signature.ts'
import { OutboxService } from '../src/outbox/outbox.service.ts'
import { Harness, type Json } from './harness.ts'

/** A file shaped like a signed PDF: the signature holds the digest of everything around it. */
function signedPdf(): Buffer {
  const head = (b: number, c: number, d: number) => `%PDF-1.7\n/ByteRange [0 ${String(b).padStart(5, '0')} ${String(c).padStart(5, '0')} ${String(d).padStart(5, '0')}]\n/Contents `
  const tail = '\n%%EOF\n', room = 130, b = head(0, 0, 0).length, c = b + room
  const around = Buffer.from(head(b, c, tail.length) + tail)
  const digest = createHash('sha256').update(around).digest('hex')
  return Buffer.from(`${head(b, c, tail.length)}<3031${digest.padEnd(room - 6, '0')}>${tail}`)
}

// Long enough that sealed text, which is random, cannot contain it by chance.
const REFRESH = 'google-refresh-token-for-the-test'

/** Stands in for Meta, Google and DocuSign. */
const got: Array<{ path: string; method: string; body: string; auth: string }> = []
let busy: Array<{ start: string; end: string }> = [], envelope = 'sent'
const stub = createServer((req, res) => {
  let body = ''
  req.on('data', (d) => (body += d))
  req.on('end', () => {
    const path = req.url!.split('?')[0]!, send = (b: unknown) => res.end(JSON.stringify(b))
    got.push({ path, method: req.method!, body, auth: String(req.headers.authorization ?? '') })
    if (path.endsWith('/messages')) return send({ messages: [{ id: 'wamid.1' }] })
    if (path === '/token') return send({ access_token: 'at', refresh_token: REFRESH })
    if (path === '/freeBusy') return send({ calendars: { primary: { busy } } })
    if (path.startsWith('/calendars/primary/events')) return req.method === 'DELETE' ? res.writeHead(204).end() : send({ id: 'ev1' })
    if (path === '/oauth/token') return send({ access_token: 'ds' })
    if (path.endsWith('/envelopes')) return send({ envelopeId: 'env-1' })
    if (path.endsWith('/documents/combined')) return res.end(signedPdf())
    if (path.endsWith('/envelopes/env-1')) return send({ status: envelope })
    res.writeHead(404).end()
  })
})

describe('the last connections', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params)) as Promise<any[]>
  const env: Record<string, string> = {}
  let product: any, partner: any

  beforeAll(async () => {
    await new Promise<void>((done) => stub.listen(0, done))
    const url = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`
    Object.assign(env, { WHATSAPP_TOKEN: 'w', WHATSAPP_PHONE_ID: '55', WHATSAPP_TEMPLATE: 'notice', WHATSAPP_URL: url,
      GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'gs', GOOGLE_TOKEN_URL: `${url}/token`, GOOGLE_CALENDAR_URL: url,
      DOCUSIGN_INTEGRATION_KEY: 'ik', DOCUSIGN_USER_ID: 'u', DOCUSIGN_ACCOUNT_ID: 'a', DOCUSIGN_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), DOCUSIGN_BASE_URL: url, DOCUSIGN_AUTH_URL: url })
    await h.start('partner_platform_test_links')
    Object.assign(process.env, env)
    product = await h.product()
    partner = await h.partnerFor(product.id)
  })
  afterAll(async () => { for (const k of Object.keys(env)) delete process.env[k]; stub.close(); await h.stop() })

  it('US-210 sends WhatsApp notices only to partners who agreed', async () => {
    await sql(`UPDATE core.users SET phone = '01712 345678' WHERE id IN (SELECT user_id FROM core.memberships WHERE org_id = $1)`, [partner.id])
    const queued = () => sql(`SELECT recipient, body FROM core.outbox WHERE channel = 'whatsapp'`)
    await h.deal(partner, product.id)
    expect(await queued()).toHaveLength(0)
    await partner.ok('PUT', '/auth/me/whatsapp', { on: true })
    await h.deal(partner, product.id)
    expect((await queued())[0].recipient).toBe('+8801712345678')
    await h.app.get(OutboxService).deliver()
    const sent = got.find((r) => r.path === '/55/messages')!
    expect(JSON.parse(sent.body)).toMatchObject({ messaging_product: 'whatsapp', to: '8801712345678', template: { name: 'notice' } })
    expect(sent.auth).toBe('Bearer w')
  })

  it('US-235 takes busy times from a connected calendar and puts meetings into it', async () => {
    const hours = { timeZone: 'UTC', kinds: ['demo'], meetingLink: 'https://meet.example/room', noticeHours: 0, bufferMinutes: 0, hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, from: '09:00', to: '17:00' })) }
    await h.admin.ok('PUT', '/desk/calendar', hours)
    const times = async (): Promise<string[]> => (await h.call('GET', '/public/times')).body.find((k: Json) => k.kind === 'demo')?.times ?? []
    const first = (await times())[0]!
    busy = [{ start: first, end: new Date(Date.parse(first) + 3_600_000).toISOString() }]
    await h.admin.ok('POST', '/desk/calendar/external/google', { code: 'c' })
    expect((await h.admin.ok('GET', '/desk/calendar/external'))[0]).toMatchObject({ id: 'google', connected: true })
    expect(await times()).not.toContain(first)
    const [link] = await sql(`SELECT token_sealed FROM core.calendar_links`)
    expect(link.token_sealed).not.toContain(REFRESH)

    await partner.ok('POST', '/partner/meetings', { kind: 'demo', startsAt: (await times())[0], timeZone: 'UTC' })
    await h.sweep()
    expect(got.filter((r) => r.path === '/calendars/primary/events' && r.method === 'POST')).toHaveLength(1)
    await h.admin.ok('DELETE', '/desk/calendar/external')
    expect(await times()).toContain(first)
  })

  it('US-238 keeps a signed document with the deal, and refuses one changed after signing', async () => {
    const good = signedPdf(), changed = Buffer.from(good.toString('latin1').replace('%%EOF', '%%EOF\nmore'), 'latin1'), edited = Buffer.from(good.toString('latin1').replace('1.7', '1.6'), 'latin1')
    expect([signatureState(good), signatureState(changed), signatureState(edited), signatureState(Buffer.from('%PDF-1.7'))]).toEqual(['intact', 'changed', 'changed', 'none'])
    const deal = await h.deal(partner, product.id)
    const upload = (data: Buffer) => ({ label: 'Order form', mime: 'application/pdf', data: data.toString('base64'), purpose: 'contract', visibleTo: ['customer'] })
    expect(await h.admin.no('POST', `/work/deals/${deal}/files`, upload(edited))).toMatch(/changed after it was signed/)
    await h.admin.ok('POST', `/work/deals/${deal}/files`, upload(good))
    expect((await sql(`SELECT signed FROM core.files WHERE opportunity_id = $1`, [deal]))[0].signed).toBe(true)

    expect((await partner.req('POST', `/work/deals/${deal}/signatures`, { label: 'x', mime: 'application/pdf', data: 'eA==' })).status).toBe(403)
    await h.admin.ok('POST', `/work/deals/${deal}/signatures`, { label: 'Contract', mime: 'application/pdf', data: Buffer.from('%PDF-1.7 contract').toString('base64') })
    await h.sweep()
    envelope = 'completed'
    await h.sweep()
    const after = await h.admin.ok('GET', `/work/deals/${deal}/signatures`)
    expect(after.requests[0]).toMatchObject({ status: 'completed' })
    expect((await sql(`SELECT label, signed FROM core.files WHERE id = $1`, [after.requests[0].file_id]))[0]).toEqual({ label: 'Signed: Contract', signed: true })
  })
})
