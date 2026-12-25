import { describe, expect, it } from 'vitest'
import { freeTimes, inZone, isTimeZone, momentIn, type Person } from '../src/index.ts'

const iso = (d: Date[]) => d.map((x) => x.toISOString().slice(5, 16))
const span = (from: string, to: string) => ({ from: new Date(from), to: new Date(to) })
const person = (p: Partial<Person>): Person => ({ zone: 'UTC', hours: [{ weekday: 1, from: 540, to: 660 }], away: [], busy: [], bufferMinutes: 0, ...p })
// 4 January 2027 is a Monday.
const week = span('2027-01-04T00:00:00Z', '2027-01-10T00:00:00Z')

describe('free times', () => {
  it('follow the working hours, and a meeting must fit before they end', () => {
    expect(iso(freeTimes(person({}), week, 60))).toEqual(['01-04T09:00', '01-04T09:30', '01-04T10:00'])
    expect(freeTimes(person({}), week, 180)).toEqual([])
  })
  it('leave out meetings with room around them, time off, and what is too soon', () => {
    expect(iso(freeTimes(person({ busy: [span('2027-01-04T10:00:00Z', '2027-01-04T10:30:00Z')] }), week, 30))).toEqual(['01-04T09:00', '01-04T09:30', '01-04T10:30'])
    expect(iso(freeTimes(person({ busy: [span('2027-01-04T10:00:00Z', '2027-01-04T10:30:00Z')], bufferMinutes: 10 }), week, 30))).toEqual(['01-04T09:00'])
    expect(freeTimes(person({ away: [span('2027-01-04T00:00:00Z', '2027-01-05T00:00:00Z')] }), week, 30)).toEqual([])
    expect(iso(freeTimes(person({}), { ...week, from: new Date('2027-01-04T09:45:00Z') }, 30))).toEqual(['01-04T10:00', '01-04T10:30'])
  })
  it('keep the local hour when the clock changes', () => {
    // Germany moves to summer time on 28 March 2027. Nine in the morning is 08:00 UTC before and 07:00 UTC after.
    const p = person({ zone: 'Europe/Berlin', hours: [{ weekday: 6, from: 540, to: 570 }, { weekday: 1, from: 540, to: 570 }] })
    expect(iso(freeTimes(p, span('2027-03-27T00:00:00Z', '2027-03-30T00:00:00Z'), 30))).toEqual(['03-27T08:00', '03-29T07:00'])
    expect(momentIn('Europe/Berlin', Date.UTC(2027, 2, 28, 2, 30))).toBeUndefined()
  })
  it('belong to the local weekday, also far from London', () => {
    expect(iso(freeTimes(person({ zone: 'Pacific/Auckland', hours: [{ weekday: 1, from: 480, to: 510 }] }), span('2027-01-02T00:00:00Z', '2027-01-08T00:00:00Z'), 30))).toEqual(['01-03T19:00'])
    expect(inZone(new Date('2027-01-05T04:00:00Z'), 'Asia/Dhaka')).toBe('Tue, 5 Jan 2027, 10:00 (Asia/Dhaka)')
    expect([isTimeZone('Asia/Dhaka'), isTimeZone('Mars/Base')]).toEqual([true, false])
  })
})
