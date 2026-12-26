import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

/** SECRETS_KEY is 32 random bytes in base64. Development falls back to a fixed key, which production refuses. */
function key(): Buffer {
  const given = process.env.SECRETS_KEY
  if (given) {
    const k = Buffer.from(given, 'base64')
    if (k.length !== 32) throw new Error('SECRETS_KEY must be 32 bytes in base64')
    return k
  }
  if (process.env.NODE_ENV === 'production') throw new Error('Set SECRETS_KEY to store payout details')
  return createHash('sha256').update('development only').digest()
}
/** Encrypts with AES-256-GCM. `owner` is bound in, so a value copied to another organization cannot be read there. */
export function seal(value: unknown, owner: string): string {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(), iv)
  c.setAAD(Buffer.from(owner))
  return Buffer.concat([iv, c.update(JSON.stringify(value), 'utf8'), c.final(), c.getAuthTag()]).toString('base64')
}
export function unseal<T>(sealed: string, owner: string): T {
  const b = Buffer.from(sealed, 'base64'), d = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12))
  d.setAAD(Buffer.from(owner))
  d.setAuthTag(b.subarray(-16))
  return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8')) as T
}
/** For keys made from the one secret the server holds, so they need no setting of their own. */
export const secretsKey = (): Buffer => key()
