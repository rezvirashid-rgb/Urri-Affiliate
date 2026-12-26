/** Google and Microsoft calendars: busy times come in, booked meetings go out. */
const env = (k: string) => process.env[k] ?? ''
export interface Busy { start: string; end: string }
export interface CalendarEvent { title: string; start: string; end: string; details: string }

interface Calendar {
  name: string
  keys: string[]
  consentUrl: (redirect: string, state: string) => string
  tokenUrl: () => string
  scope: string
  busy: (token: string, from: string, to: string) => Promise<Busy[]>
  /** Creates, changes or removes one event. Returns its identifier. */
  write: (token: string, id: string | null, e: CalendarEvent | null) => Promise<string>
}
async function call(url: string, token: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}): Promise<any> {
  const r = await fetch(url, { method, signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { 'content-type': 'application/json' }), ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  if (method === 'DELETE' && (r.ok || r.status === 404 || r.status === 410)) return {}
  if (!r.ok) throw new Error(`The calendar answered ${r.status}`)
  return r.json()
}
const gBase = () => env('GOOGLE_CALENDAR_URL') || 'https://www.googleapis.com/calendar/v3'
const mBase = () => env('MICROSOFT_GRAPH_URL') || 'https://graph.microsoft.com/v1.0'
/** Microsoft takes the time and its zone apart: no "Z" on the time itself. */
const graphTime = (iso: string) => ({ dateTime: new Date(iso).toISOString().replace('Z', ''), timeZone: 'UTC' })
const utc = (s: string) => new Date(/[Z+]/.test(s) ? s : `${s}Z`).toISOString()

export const CALENDARS: Record<'google' | 'microsoft', Calendar> = {
  google: {
    name: 'Google Calendar', keys: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    scope: 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy',
    consentUrl(redirect, state) { return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: env('GOOGLE_CLIENT_ID'), redirect_uri: redirect, response_type: 'code', scope: this.scope, access_type: 'offline', prompt: 'consent', state })}` },
    tokenUrl: () => env('GOOGLE_TOKEN_URL') || 'https://oauth2.googleapis.com/token',
    async busy(token, from, to) { return (await call(`${gBase()}/freeBusy`, token, 'POST', { timeMin: from, timeMax: to, items: [{ id: 'primary' }] })).calendars?.primary?.busy ?? [] },
    async write(token, id, e) {
      const url = `${gBase()}/calendars/primary/events${id ? `/${encodeURIComponent(id)}` : ''}`
      if (!e) { await call(url, token, 'DELETE'); return id! }
      return String((await call(url, token, id ? 'PUT' : 'POST', { summary: e.title, description: e.details, start: { dateTime: e.start }, end: { dateTime: e.end } })).id)
    },
  },
  microsoft: {
    name: 'Microsoft 365', keys: ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET'],
    scope: 'offline_access https://graph.microsoft.com/Calendars.ReadWrite',
    consentUrl(redirect, state) { return `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${new URLSearchParams({ client_id: env('MICROSOFT_CLIENT_ID'), redirect_uri: redirect, response_type: 'code', scope: this.scope, state })}` },
    tokenUrl: () => env('MICROSOFT_TOKEN_URL') || 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    async busy(token, from, to) {
      const found: any[] = []
      // A full calendar comes in pages, each naming the next. Only Microsoft's own address is followed.
      let url: string | undefined = `${mBase()}/me/calendarView?${new URLSearchParams({ startDateTime: from, endDateTime: to, $select: 'start,end,showAs', $top: '500' })}`
      for (let page = 0; url?.startsWith(`${mBase()}/`) && page < 20; page++) {
        const answer: any = await call(url, token, 'GET', undefined, { prefer: 'outlook.timezone="UTC"' })
        found.push(...(answer.value ?? []))
        url = answer['@odata.nextLink']
      }
      return found.filter((e) => e.showAs !== 'free').map((e) => ({ start: utc(e.start.dateTime), end: utc(e.end.dateTime) }))
    },
    async write(token, id, e) {
      const url = `${mBase()}/me/events${id ? `/${encodeURIComponent(id)}` : ''}`
      if (!e) { await call(url, token, 'DELETE'); return id! }
      return String((await call(url, token, id ? 'PATCH' : 'POST', { subject: e.title, body: { contentType: 'text', content: e.details }, start: graphTime(e.start), end: graphTime(e.end) })).id)
    },
  },
}
export type Provider = keyof typeof CALENDARS
export const calendarReady = (p: Provider) => CALENDARS[p].keys.every((k) => env(k))

/** Exchanges a code, or a kept refresh token, for an access token. */
export async function calendarToken(p: Provider, grant: Record<string, string>): Promise<{ access: string; refresh?: string }> {
  const c = CALENDARS[p], key = p.toUpperCase()
  const r = await fetch(c.tokenUrl(), { method: 'POST', signal: AbortSignal.timeout(20_000), body: new URLSearchParams({ client_id: env(`${key}_CLIENT_ID`), client_secret: env(`${key}_CLIENT_SECRET`), ...grant }) })
  const b: any = await r.json().catch(() => ({}))
  if (!r.ok || !b.access_token) throw new Error(`The calendar sign-in was refused: ${String(b.error ?? r.status)}`)
  return { access: b.access_token, refresh: b.refresh_token }
}
