import { createSign } from 'node:crypto'

/** DocuSign, signing in as one user with a key pair (the JWT grant). */
const env = (k: string) => process.env[k] ?? ''
export const docusignReady = () => ['DOCUSIGN_INTEGRATION_KEY', 'DOCUSIGN_USER_ID', 'DOCUSIGN_ACCOUNT_ID', 'DOCUSIGN_PRIVATE_KEY'].every((k) => env(k))
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')

async function call(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  const auth = env('DOCUSIGN_AUTH_URL') || 'https://account-d.docusign.com', now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: env('DOCUSIGN_INTEGRATION_KEY'), sub: env('DOCUSIGN_USER_ID'), aud: new URL(auth).host, iat: now, exp: now + 3000, scope: 'signature impersonation' })}`
  const assertion = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(env('DOCUSIGN_PRIVATE_KEY').replace(/\\n/g, '\n'), 'base64url')}`
  const t: any = await (await fetch(`${auth}/oauth/token`, { method: 'POST', signal: AbortSignal.timeout(20_000), body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) })).json().catch(() => ({}))
  if (!t.access_token) throw new Error(`DocuSign did not accept the sign-in: ${String(t.error ?? '')}`)
  const r = await fetch(`${env('DOCUSIGN_BASE_URL') || 'https://demo.docusign.net'}/restapi/v2.1/accounts/${env('DOCUSIGN_ACCOUNT_ID')}${path}`, {
    method: init.method ?? 'GET', signal: AbortSignal.timeout(30_000), headers: { authorization: `Bearer ${t.access_token}`, ...(init.body !== undefined && { 'content-type': 'application/json' }) }, ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
  })
  if (!r.ok) throw new Error(`DocuSign answered ${r.status}`)
  return r
}
export async function sendEnvelope(d: { label: string; pdf: string; name: string; email: string }): Promise<string> {
  const r: any = await (await call('/envelopes', { method: 'POST', body: { emailSubject: `Please sign: ${d.label}`.slice(0, 100), status: 'sent', documents: [{ documentBase64: d.pdf, name: d.label, fileExtension: 'pdf', documentId: '1' }], recipients: { signers: [{ email: d.email, name: d.name, recipientId: '1', routingOrder: '1' }] } } })).json()
  if (!r.envelopeId) throw new Error('DocuSign did not return an envelope')
  return String(r.envelopeId)
}
export const envelopeStatus = async (id: string): Promise<string> => String(((await (await call(`/envelopes/${encodeURIComponent(id)}`)).json()) as any).status)
export const signedDocument = async (id: string): Promise<Buffer> => Buffer.from(await (await call(`/envelopes/${encodeURIComponent(id)}/documents/combined`)).arrayBuffer())
