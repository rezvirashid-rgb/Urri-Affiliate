import { createHash, createHmac } from 'node:crypto'
import { connect } from 'node:net'

/** Virus scanning by a ClamAV server, and file storage in any S3-compatible service. Both are off until set in the server's environment. */
export const scanner = () => process.env.CLAMAV_ADDRESS ?? ''
export const storageReady = () => !!(process.env.S3_ENDPOINT && process.env.S3_BUCKET && process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY)

/** Sends one command to ClamAV and returns its answer. */
function clamd(send: Buffer[]): Promise<string> {
  const [host = 'localhost', port = '3310'] = scanner().split(':')
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), host), got: Buffer[] = []
    socket.setTimeout(20_000, () => socket.destroy(new Error('The virus scanner did not answer in time')))
    socket.on('connect', () => { for (const b of send) socket.write(b) })
    socket.on('data', (d) => got.push(d))
    socket.on('end', () => resolve(Buffer.concat(got).toString().replace(/\0/g, '').trim()))
    socket.on('error', reject)
  })
}

/** The name of what was found, or nothing for a clean file. Anything other than a clear answer is an error, so no file slips through. */
export async function virusIn(bytes: Buffer): Promise<string | undefined> {
  const size = Buffer.alloc(4), end = Buffer.alloc(4), parts: Buffer[] = [Buffer.from('zINSTREAM\0')]
  for (let at = 0; at < bytes.length; at += 1_000_000) { const chunk = bytes.subarray(at, at + 1_000_000), n = Buffer.alloc(4); n.writeUInt32BE(chunk.length); parts.push(n, chunk) }
  size.writeUInt32BE(0); parts.push(end)
  const answer = await clamd(parts)
  if (answer.endsWith(' OK')) return undefined
  const found = /: (.+) FOUND$/.exec(answer)
  if (found) return found[1]
  throw new Error(`The virus scanner answered: ${answer || 'nothing'}`)
}
export async function pingScanner(): Promise<void> {
  const answer = await clamd([Buffer.from('zPING\0')])
  if (answer !== 'PONG') throw new Error(`Unexpected answer: ${answer}`)
}

const hex = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
const mac = (key: Buffer | string, s: string): Buffer => createHmac('sha256', key).update(s).digest()

/** A request signed the way S3 and compatible services expect (signature version 4). */
export function signS3(method: string, url: URL, body: Buffer, at: Date, key: string, secret: string, region: string): Record<string, string> {
  const stamp = at.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = stamp.slice(0, 8), payload = hex(body), scope = `${day}/${region}/s3/aws4_request`
  const signed = 'host;x-amz-content-sha256;x-amz-date'
  const request = `${method}\n${url.pathname}\n\nhost:${url.host}\nx-amz-content-sha256:${payload}\nx-amz-date:${stamp}\n\n${signed}\n${payload}`
  const signature = mac(mac(mac(mac(mac(`AWS4${secret}`, day), region), 's3'), 'aws4_request'), `AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hex(request)}`).toString('hex')
  return { 'x-amz-date': stamp, 'x-amz-content-sha256': payload, authorization: `AWS4-HMAC-SHA256 Credential=${key}/${scope}, SignedHeaders=${signed}, Signature=${signature}` }
}

async function s3(method: 'PUT' | 'GET' | 'DELETE', key: string, body: Buffer = Buffer.alloc(0)): Promise<Buffer> {
  const url = new URL(`${process.env.S3_ENDPOINT!.replace(/\/$/, '')}/${process.env.S3_BUCKET}/${key}`)
  const headers = signS3(method, url, body, new Date(), process.env.S3_ACCESS_KEY!, process.env.S3_SECRET_KEY!, process.env.S3_REGION ?? 'us-east-1')
  const r = await fetch(url, { method, headers, ...(method === 'PUT' && { body: new Uint8Array(body) }), signal: AbortSignal.timeout(30_000) })
  if (!r.ok) throw new Error(`File storage refused (${r.status})`)
  return Buffer.from(await r.arrayBuffer())
}
export const putObject = (key: string, bytes: Buffer) => s3('PUT', key, bytes).then(() => undefined)
export const getObject = (key: string) => s3('GET', key)
export const removeObject = (key: string) => s3('DELETE', key).then(() => undefined)
