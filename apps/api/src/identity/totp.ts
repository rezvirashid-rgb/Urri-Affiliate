import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/** Time-based codes as authenticator apps make them (RFC 6238, six digits, thirty seconds). */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function newSecret(): string {
  return [...randomBytes(32)].map((b) => ALPHABET[b % 32]).join('')
}
function bytes(secret: string): Buffer {
  const bits = [...secret].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('')
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))
}
export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const h = createHmac('sha1', bytes(secret)).update(counter).digest(), at = h[h.length - 1]! & 15
  return String((h.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
export const stepOf = (ms: number) => Math.floor(ms / 30_000)
/** The step a code belongs to, allowing for a clock that is half a minute out. A step already used is refused. */
export function matchStep(secret: string, code: string, now: number, used = -1): number | undefined {
  const given = Buffer.from(code)
  return [-1, 0, 1].map((d) => stepOf(now) + d).find((s) => s > used && given.length === 6 && timingSafeEqual(given, Buffer.from(codeAt(secret, s))))
}
