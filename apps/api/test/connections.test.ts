import { createServer as createHttp } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { signS3 } from '../src/files/storage.ts'
import { Harness } from './harness.ts'

/** Stand-ins that answer the way the real services are documented to. */
const stored = new Map<string, Buffer>(), refused: string[] = []
const clam = createServer((socket) => {
  let got = Buffer.alloc(0)
  socket.on('data', (d) => {
    got = Buffer.concat([got, d])
    if (got.toString('latin1').startsWith('zPING')) return void socket.end('PONG\0')
    if (got.subarray(-4).equals(Buffer.alloc(4))) socket.end(got.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0')
  })
})
const s3 = createHttp((req, res) => {
  const parts: Buffer[] = []
  req.on('data', (d) => parts.push(d))
  req.on('end', () => {
    const body = Buffer.concat(parts), at = String(req.headers['x-amz-date'] ?? '').replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z')
    const expected = signS3(req.method!, new URL(req.url!, `http://${req.headers.host}`), body, new Date(at), 'test-key', 'test-secret', 'us-east-1').authorization
    if (req.headers.authorization !== expected) { refused.push(req.url!); return void res.writeHead(403).end() }
    if (req.method === 'PUT') stored.set(req.url!, body)
    else if (req.method === 'DELETE') stored.delete(req.url!)
    else if (!stored.has(req.url!)) return void res.writeHead(404).end()
    res.end(req.method === 'GET' ? stored.get(req.url!) : '')
  })
})

describe('outside services', () => {
  const h = new Harness()
  const file = (text: string) => ({ label: 'Note', mime: 'text/plain', data: Buffer.from(text).toString('base64') })
  beforeAll(async () => {
    await Promise.all([clam, s3].map((s) => new Promise<void>((done) => s.listen(0, done))))
    await h.start('partner_platform_test_connections')
  })
  afterAll(async () => {
    for (const k of ['CLAMAV_ADDRESS', 'S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY']) delete process.env[k]
    clam.close(); s3.close()
    await h.stop()
  })
  const verify = (partner: any, text: string) => partner.req('POST', '/account/verification', { ...file(text), label: 'Proof of address' })
  const states = async () => Object.fromEntries((await h.admin.ok('GET', '/desk/connections')).map((c: any) => [c.id, c.state]))

  it('US-225 is hidden until set, then refuses a virus and keeps files outside the database', async () => {
    expect((await states()).scanner).toBe('ready')
    process.env.CLAMAV_ADDRESS = `127.0.0.1:${(clam.address() as AddressInfo).port}`
    Object.assign(process.env, { S3_ENDPOINT: `http://127.0.0.1:${(s3.address() as AddressInfo).port}`, S3_BUCKET: 'files', S3_ACCESS_KEY: 'test-key', S3_SECRET_KEY: 'test-secret' })
    await h.admin.ok('POST', '/desk/connections/scanner/test', {})
    await h.admin.ok('POST', '/desk/connections/storage/test', {})
    expect(await states()).toMatchObject({ scanner: 'connected', storage: 'connected', email: 'ready' })

    const partner = await h.org('partner')
    const virus = await verify(partner, 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*')
    expect(virus.body.message).toMatch(/virus scanner found Eicar/)
    expect(stored.size).toBe(0)
    expect((await verify(partner, 'A clean proof of address')).status).toBeLessThan(300)
    const [row] = await h.db.system((tx) => tx.rows(`SELECT id, bytes, storage_key FROM core.files`)) as any
    expect(row.bytes).toBeNull()
    expect(stored.get(`/files/${row.storage_key}`)!.toString()).toBe('A clean proof of address')
    expect((await partner.req('GET', `/account/files/${row.id}`)).text).toBe('A clean proof of address')
    expect(refused).toEqual([])

    process.env.CLAMAV_ADDRESS = '127.0.0.1:1'
    expect((await verify(partner, 'x')).body.message).toMatch(/cannot be checked/)
    expect(await h.admin.no('POST', '/desk/connections/scanner/test', {})).toMatch(/test failed/)
    expect((await states()).scanner).toBe('failing')
  })
})

describe('mobile verification', () => {
  const h = new Harness()
  const texts: Array<{ To: string; Body: string; auth: string }> = []
  const sms = createHttp((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => { const p = new URLSearchParams(body); texts.push({ To: p.get('To')!, Body: p.get('Body')!, auth: String(req.headers.authorization) }); res.end(JSON.stringify({ sid: 'SM1' })) })
  })
  beforeAll(async () => {
    await new Promise<void>((done) => sms.listen(0, done))
    await h.start('partner_platform_test_connections')
    Object.assign(process.env, { SMS_PROVIDER: 'twilio', TWILIO_SID: 'AC1', TWILIO_TOKEN: 't', TWILIO_FROM: '+15550000000', SMS_BASE_URL: `http://127.0.0.1:${(sms.address() as AddressInfo).port}` })
  })
  afterAll(async () => { for (const k of ['SMS_PROVIDER', 'TWILIO_SID', 'TWILIO_TOKEN', 'TWILIO_FROM', 'SMS_BASE_URL']) delete process.env[k]; sms.close(); await h.stop() })

  it('US-003 accepts the right code once, and refuses a wrong or old one', async () => {
    const partner = await h.org('partner')
    await h.db.system((tx) => tx.rows(`UPDATE core.users SET phone = '01712 345678' WHERE id IN (SELECT user_id FROM core.memberships WHERE org_id = $1)`, [partner.id]))
    await partner.ok('POST', '/auth/phone/send', {})
    expect(texts[0]!.To).toBe('+8801712345678')
    expect(texts[0]!.auth).toBe(`Basic ${Buffer.from('AC1:t').toString('base64')}`)
    const code = /\d{6}/.exec(texts[0]!.Body)![0]
    expect(await partner.no('POST', '/auth/phone/send', {})).toMatch(/just sent/)
    expect(await partner.no('POST', '/auth/phone/verify', { code: code === '000000' ? '000001' : '000000' })).toMatch(/wrong or has run out/)
    h.advance(1)
    expect(await partner.no('POST', '/auth/phone/verify', { code })).toMatch(/wrong or has run out/)
    await partner.ok('POST', '/auth/phone/send', {})
    await partner.ok('POST', '/auth/phone/verify', { code: /\d{6}/.exec(texts[1]!.Body)![0] })
    expect((await partner.ok('GET', '/auth/me')).phoneVerified).toBe(true)
  })
})

describe('Google sign-in', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params))
  let claims: Record<string, unknown> = {}
  const google = createHttp((req, res) => { req.resume(); req.on('end', () => res.end(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y` }))) })
  const good = (email: string) => ({ iss: 'https://accounts.google.com', aud: 'client-1', exp: Math.floor(Date.now() / 1000) + 300, email, email_verified: true, name: 'Person' })
  const sign = () => h.call('POST', '/auth/google', { code: 'c', redirectUri: 'http://localhost/auth/google/callback' })
  beforeAll(async () => {
    await new Promise<void>((done) => google.listen(0, done))
    await h.start('partner_platform_test_connections')
    Object.assign(process.env, { GOOGLE_CLIENT_ID: 'client-1', GOOGLE_CLIENT_SECRET: 's', GOOGLE_TOKEN_URL: `http://127.0.0.1:${(google.address() as AddressInfo).port}/token` })
  })
  afterAll(async () => { for (const k of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_TOKEN_URL']) delete process.env[k]; google.close(); await h.stop() })

  it('US-004 joins an account only when its email is confirmed, and refuses a token meant for someone else', async () => {
    const partner = await h.org('partner')
    const [{ email }] = await sql(`SELECT u.email FROM core.users u JOIN core.memberships m ON m.user_id = u.id WHERE m.org_id = $1`, [partner.id]) as any
    await sql(`UPDATE core.users SET email_verified_at = NULL WHERE email = $1`, [email])
    claims = good(email)
    expect((await sign()).body.message).toMatch(/Confirm your email/)
    await sql(`UPDATE core.users SET email_verified_at = now() WHERE email = $1`, [email])
    expect((await sign()).body.token).toBeTruthy()
    claims = { ...good(email), aud: 'another-app' }
    expect((await sign()).body.message).toMatch(/did not work/)
    claims = good('new@person.example')
    expect((await sign()).body.register).toEqual({ email: 'new@person.example', name: 'Person' })
  })
})
