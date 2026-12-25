import { createECDH, createHmac, createPrivateKey, sign } from 'node:crypto'
import { secretsKey } from '../shared/secrets.ts'

/** Browser push without a payload: the alert only wakes the phone, which then asks us what happened. So no message text passes through the push service. */

/** Only the browsers' own push services are called, never an address a person can point anywhere. */
export const pushHost = (url: string): boolean => {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && (/(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/).test(u.hostname)
  } catch { return false }
}

/** The signing pair comes from SECRETS_KEY, so there is nothing more to set up. */
function pair(): { publicKey: Buffer; privateKey: Buffer } {
  const privateKey = createHmac('sha256', secretsKey()).update('push').digest()
  const ecdh = createECDH('prime256v1')
  ecdh.setPrivateKey(privateKey)
  return { publicKey: ecdh.getPublicKey(), privateKey }
}
export const pushPublicKey = (): string => pair().publicKey.toString('base64url')

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')
export async function sendPush(endpoint: string): Promise<'sent' | 'gone'> {
  if (!pushHost(endpoint)) return 'gone'
  const { publicKey, privateKey } = pair()
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: privateKey.toString('base64url'), x: publicKey.subarray(1, 33).toString('base64url'), y: publicKey.subarray(33).toString('base64url') } })
  const head = `${b64({ typ: 'JWT', alg: 'ES256' })}.${b64({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: process.env.APP_URL ?? 'http://localhost:3000' })}`
  const jwt = `${head}.${sign('sha256', Buffer.from(head), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
  const r = await fetch(endpoint, { method: 'POST', headers: { authorization: `vapid t=${jwt}, k=${publicKey.toString('base64url')}`, ttl: '86400', 'content-length': '0' }, signal: AbortSignal.timeout(10_000) })
  if (r.status === 404 || r.status === 410) return 'gone'
  if (!r.ok) throw new Error(`The push service answered ${r.status}`)
  return 'sent'
}
