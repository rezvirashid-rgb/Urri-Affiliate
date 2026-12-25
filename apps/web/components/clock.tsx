'use client'
import { useEffect, useState, useSyncExternalStore } from 'react'

const never = () => () => {}
/** The visitor's own time zone. Undefined on the server, where nobody knows it yet. */
export const useZone = () => useSyncExternalStore(never, () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', () => undefined)
const show = (at: string, zone: string) => new Date(at).toLocaleString('en-GB', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
/** A moment on the visitor's own clock. */
export function Local({ at }: { at: string }) {
  const zone = useZone()
  return <time dateTime={at}>{show(at, zone ?? 'UTC')} <span className="zone">{zone ?? 'UTC'}</span></time>
}

export interface Bookable { kind: string; name: string; minutes: number; times: string[] }
/** Kind, day and time, all in the visitor's own time zone. */
export function TimePicker({ kinds, phone = true }: { kinds: Bookable[]; phone?: boolean }) {
  const zone = useZone(), [kind, setKind] = useState(kinds[0]?.kind), [day, setDay] = useState<string>()
  if (!zone) return <p className="wide">Loading the free times.</p>
  const chosen = kinds.find((k) => k.kind === kind) ?? kinds[0]!, days = new Map<string, string[]>()
  for (const t of chosen.times) { const d = new Date(t).toLocaleDateString('en-CA', { timeZone: zone }); days.set(d, [...(days.get(d) ?? []), t]) }
  const at = day && days.has(day) ? day : [...days.keys()][0]!
  const label = (d: string) => new Date(days.get(d)![0]!).toLocaleDateString('en-GB', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long' })
  return <>
    <input type="hidden" name="timeZone" value={zone} />
    {kinds.length > 1 && <div className="field"><label><span>What is it for?</span><select name="kind" value={chosen.kind} onChange={(e) => setKind(e.target.value)}>{kinds.map((k) => <option key={k.kind} value={k.kind}>{k.name}, {k.minutes} minutes</option>)}</select></label></div>}
    {kinds.length === 1 && <input type="hidden" name="kind" value={chosen.kind} />}
    <div className="field"><label><span>Day</span><select value={at} onChange={(e) => setDay(e.target.value)}>{[...days.keys()].map((d) => <option key={d} value={d}>{label(d)}</option>)}</select></label></div>
    <fieldset className="field wide times"><legend>Free times, {zone}</legend><div>{days.get(at)!.map((t) => <label key={t}><input type="radio" name="startsAt" value={t} required /><span>{new Date(t).toLocaleTimeString('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' })}</span></label>)}</div></fieldset>
    {phone && chosen.kind === 'call' && <div className="field wide"><label><span>Phone number we should call</span><input name="phone" type="tel" autoComplete="tel" /></label></div>}
  </>
}

export function ZoneSelect({ value }: { value?: string }) {
  const zone = useZone(), [all, setAll] = useState<string[]>([])
  useEffect(() => setAll([...new Set(['UTC', ...Intl.supportedValuesOf('timeZone')])]), [])
  const now = value ?? zone ?? 'UTC'
  return <select key={`${now}${all.length}`} name="timeZone" defaultValue={now}>{(all.includes(now) ? all : [now, ...all]).map((z) => <option key={z}>{z}</option>)}</select>
}

type Part = { from: string; to: string }
const DAYS: Array<[number, string]> = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']]
/** Working hours for each weekday, with a second part for people who take a long break. */
export function WeekInput({ start }: { start: Array<Part & { weekday: number }> }) {
  const [week, setWeek] = useState<Record<number, Part[]>>(() => Object.fromEntries(DAYS.map(([d]) => [d, start.filter((h) => h.weekday === d).map(({ from, to }) => ({ from, to }))])))
  const set = (d: number, parts: Part[]) => setWeek({ ...week, [d]: parts })
  return <fieldset className="field wide week"><legend>Hours when people may book you</legend>
    <input type="hidden" name="hours:json" value={JSON.stringify(DAYS.flatMap(([weekday]) => week[weekday]!.map((p) => ({ weekday, ...p }))))} />
    {DAYS.map(([d, name]) => { const parts = week[d]!; return <div key={d}><label className="check"><input type="checkbox" checked={parts.length > 0} onChange={(e) => set(d, e.target.checked ? [{ from: '09:00', to: '17:00' }] : [])} /><span>{name}</span></label>
      <div>{parts.map((p, i) => <span key={i}><input type="time" aria-label={`${name}, from`} value={p.from} required onChange={(e) => set(d, parts.with(i, { ...p, from: e.target.value }))} /> to <input type="time" aria-label={`${name}, to`} value={p.to} required onChange={(e) => set(d, parts.with(i, { ...p, to: e.target.value }))} /></span>)}
        {parts.length === 1 && <button type="button" className="plain" onClick={() => set(d, [...parts, { from: '18:00', to: '20:00' }])}>Add a second part</button>}{parts.length === 2 && <button type="button" className="plain" onClick={() => set(d, parts.slice(0, 1))}>Remove the second part</button>}</div></div> })}</fieldset>
}
