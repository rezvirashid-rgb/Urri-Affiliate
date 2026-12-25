import type { Row, Tx } from '@app/db'
import { inZone, meetingName } from '@app/domain'
import { appUrl, queueEmail } from '../shared/core.ts'

/** A calendar file that opens in any calendar app. A later one with the same id replaces it. */
export function calendarFile(m: Row, platform: string): string {
  const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '')
  const clean = (v: string) => v.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n')
  const end = new Date(m.starts_at.getTime() + (m.minutes ?? 30) * 60_000), gone = m.status === 'cancelled'
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Partner sales//EN', `METHOD:${gone ? 'CANCEL' : 'PUBLISH'}`, 'BEGIN:VEVENT', `UID:${m.id}@demo`, `SEQUENCE:${m.sequence ?? 0}`, `STATUS:${gone ? 'CANCELLED' : 'CONFIRMED'}`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(m.starts_at)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${clean([m.product_name, meetingName(m.kind).toLowerCase()].filter(Boolean).join(' '))}`, `LOCATION:${clean(m.meeting_link ?? m.place ?? '')}`, `DESCRIPTION:${clean(`Arranged by ${platform}. Reference ${m.ref}.`)}`, 'END:VEVENT', 'END:VCALENDAR']
  return lines.join('\r\n')
}

/** Tells the person who booked, in their own time zone and with a calendar file. */
export async function mailMeeting(tx: Tx, m: Row, intro: string): Promise<void> {
  const what = meetingName(m.kind)
  const where = m.status === 'cancelled' ? '' : m.mode === 'phone' ? `We call ${m.place}.` : m.mode === 'in_person' ? `Place: ${m.place}` : m.meeting_link ? `Join here: ${m.meeting_link}` : 'We send you the link before the meeting.'
  const { name } = (await tx.row(`SELECT name FROM core.organizations WHERE kind = 'platform'`))!
  await queueEmail(tx, {
    to: m.contact_email, template: 'meeting', calendar: calendarFile(m, name),
    values: { name: m.contact_name, intro, what: m.product_name ? `${what}, ${m.product_name}` : what, when: `${inZone(m.starts_at, m.time_zone)}, ${m.minutes} minutes`, where, link: appUrl(`/meet/${m.manage_key}`) },
  })
}
