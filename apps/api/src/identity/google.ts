/** Sign-in with a Google account. Off until the server has the client settings. */
const env = (k: string) => process.env[k] ?? ''
export const googleReady = () => !!(env('GOOGLE_CLIENT_ID') && env('GOOGLE_CLIENT_SECRET'))

export const googleUrl = (redirectUri: string, state: string) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: env('GOOGLE_CLIENT_ID'), redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' })}`

/**
 * Exchanges the one-time code for the person's identity. The identity token comes straight from Google
 * over a protected connection, so its contents are checked here without a second signature check.
 */
export async function googlePerson(code: string, redirectUri: string, now: Date): Promise<{ email: string; name: string }> {
  const r = await fetch(env('GOOGLE_TOKEN_URL') || 'https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({ code, client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), redirect_uri: redirectUri, grant_type: 'authorization_code' }),
  })
  const body: any = await r.json().catch(() => ({}))
  if (!r.ok || typeof body.id_token !== 'string') throw new Error(`Google refused the sign-in: ${String(body.error ?? r.status)}`)
  const c: any = JSON.parse(Buffer.from(body.id_token.split('.')[1] ?? '', 'base64url').toString() || '{}')
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(c.iss) || c.aud !== env('GOOGLE_CLIENT_ID') || !(Number(c.exp) * 1000 > now.getTime())) throw new Error('The identity from Google is not for this platform')
  if (c.email_verified !== true || !c.email) throw new Error('Google has not confirmed this email address')
  return { email: String(c.email).toLowerCase(), name: String(c.name ?? '') }
}
