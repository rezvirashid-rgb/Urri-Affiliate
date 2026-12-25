import { type NextRequest, NextResponse } from 'next/server'

/** Remembers whose link brought a visitor, so the same partner also gets a later question or account. Only the link's own code is stored. */
export function proxy(request: NextRequest) {
  const reply = NextResponse.next(), code = request.nextUrl.pathname.split('/')[2]
  if (code && /^[\w-]{4,40}$/.test(code)) reply.cookies.set('ref', code, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== 'yes', path: '/', maxAge: 90 * 86_400 })
  return reply
}
export const config = { matcher: '/r/:code' }
