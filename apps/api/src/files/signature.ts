import { createHash } from 'node:crypto'

/**
 * Whether a PDF carries a signature, and whether the file is still as it was when signed.
 * It does not check who signed or that the certificate is trusted: a PDF reader does that.
 */
export function signatureState(pdf: Buffer): 'none' | 'intact' | 'changed' {
  const text = pdf.toString('latin1')
  const last = [...text.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)].at(-1)
  if (!last) return 'none'
  const [a, b, c, d] = last.slice(1).map(Number) as [number, number, number, number]
  if (a !== 0 || b >= c || c + d !== pdf.length) return 'changed'
  const signature = Buffer.from(text.slice(a + b, c).replace(/[<>\s]/g, ''), 'hex')
  const signed = Buffer.concat([pdf.subarray(0, b), pdf.subarray(c)])
  return ['sha256', 'sha384', 'sha512', 'sha1'].some((h) => signature.includes(createHash(h).update(signed).digest())) ? 'intact' : 'changed'
}
