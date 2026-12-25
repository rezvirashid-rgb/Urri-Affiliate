import { type NextRequest, NextResponse } from 'next/server'

/**
 * Tells the browser to run only the scripts of this app, and remembers whose link brought a visitor,
 * so the same partner also gets a later question or account. Only the link's own code is stored.
 */
export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID())
  const rules = [
    "default-src 'self'", `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ')
  const headers = new Headers(request.headers)
  headers.set('x-nonce', nonce)
  headers.set('content-security-policy', rules)
  const reply = NextResponse.next({ request: { headers } })
  reply.headers.set('content-security-policy', rules)
  const [, first, code] = request.nextUrl.pathname.split('/')
  if (first === 'r' && code && /^[\w-]{4,40}$/.test(code)) reply.cookies.set('ref', code, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== 'yes', path: '/', maxAge: 90 * 86_400 })
  return reply
}
export const config = { matcher: '/((?!_next/static|_next/image|favicon.ico|icon.svg).*)' }
