/** What people can book, and how long it takes. */
export const MEETINGS = {
  demo: { name: 'Demo', minutes: 45 }, call: { name: 'Call', minutes: 30 }, setup: { name: 'Setup session', minutes: 60 }, review: { name: 'Review', minutes: 30 },
} as const
export type MeetingKind = keyof typeof MEETINGS
export const meetingName = (kind: string): string => MEETINGS[kind as MeetingKind]?.name ?? 'Meeting'

const formats = new Map<string, Intl.DateTimeFormat>()
/** The clock on the wall in a time zone, written as if it were UTC. */
function wall(at: Date, zone: string): number {
  let f = formats.get(zone)
  if (!f) formats.set(zone, f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }))
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, Number(x.value)]))
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!)
}
export function isTimeZone(zone: string): boolean { try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true } catch { return false } }
/** The moment when a clock in `zone` shows this. Undefined when the clock skips it (start of summer time). */
export function momentIn(zone: string, wallTime: number): Date | undefined {
  // The offset can differ on both sides of a clock change, so the guess is corrected once.
  let at = wallTime - (wall(new Date(wallTime), zone) - wallTime)
  at = wallTime - (wall(new Date(at), zone) - at)
  return wall(new Date(at), zone) === wallTime ? new Date(at) : undefined
}
/** For example "Tue, 5 Jan 2027, 10:00 (Asia/Dhaka)". */
export function inZone(at: Date, zone: string): string {
  return `${at.toLocaleString('en-GB', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} (${zone})`
}

export interface Span { from: Date; to: Date }
/** `weekday` 0 is Sunday. Minutes count from midnight on the person's own clock. */
export interface WeekHours { weekday: number; from: number; to: number }
export interface Person { zone: string; hours: WeekHours[]; away: Span[]; busy: Span[]; bufferMinutes: number }
const DAY = 86_400_000, STEP = 30

/** Every moment at which this person can start a meeting. */
export function freeTimes(p: Person, window: Span, minutes: number): Date[] {
  const out: Date[] = [], buffer = p.bufferMinutes * 60_000
  const blocked = [...p.away.map((s) => [s.from.getTime(), s.to.getTime()] as const), ...p.busy.map((s) => [s.from.getTime() - buffer, s.to.getTime() + buffer] as const)]
  const first = Math.floor(wall(window.from, p.zone) / DAY) * DAY
  for (let day = first; day <= wall(window.to, p.zone); day += DAY) {
    for (const h of p.hours) {
      if (h.weekday !== new Date(day).getUTCDay()) continue
      for (let m = h.from; m + minutes <= h.to; m += STEP) {
        const at = momentIn(p.zone, day + m * 60_000)
        if (!at || at < window.from || at > window.to) continue
        const start = at.getTime(), end = start + minutes * 60_000
        if (!blocked.some(([from, to]) => start < to && end > from)) out.push(at)
      }
    }
  }
  return out.sort((a, b) => a.getTime() - b.getTime())
}
