import { describe, expect, it } from 'vitest'
import { change, monthToDate, pace, periodBefore, unusual } from '../src/index.ts'

const at = (s: string) => new Date(`${s}Z`)
describe('comparing periods', () => {
  it('says which way and by how much, and nothing where there was nothing before', () => {
    expect(change(150n, 100n)).toEqual({ direction: 'up', percent: 50 })
    expect(change(50, 100)).toEqual({ direction: 'down', percent: 50 })
    expect(change(7, 7)).toEqual({ direction: 'same', percent: 0 })
    expect(change(5, 0)).toEqual({ direction: 'up', percent: null })
    expect(change(-50, -100)).toEqual({ direction: 'up', percent: 50 })
  })
  it('compares with a stretch of the same length just before', () => {
    expect(periodBefore(at('2026-03-11T00:00:00'), at('2026-03-21T00:00:00'))).toEqual([at('2026-03-01T00:00:00'), at('2026-03-11T00:00:00')])
  })
  it('sets a part month against the same part of the month before, never past its end', () => {
    expect(monthToDate(at('2026-03-10T12:00:00'))).toEqual({ from: at('2026-03-01T00:00:00'), to: at('2026-03-10T12:00:00'), beforeFrom: at('2026-02-01T00:00:00'), beforeTo: at('2026-02-10T12:00:00') })
    expect(monthToDate(at('2026-03-31T00:00:00')).beforeTo).toEqual(at('2026-03-01T00:00:00'))
  })
})

describe('what is worth pointing out', () => {
  const steady = [100, 105, 95, 100, 102, 98]
  it('flags a month well outside the usual, and only with enough months', () => {
    expect(unusual(steady, 160)).toEqual({ kind: 'high', usual: 100 })
    expect(unusual(steady, 40)).toEqual({ kind: 'low', usual: 100 })
    expect(unusual(steady, 110)).toBeNull()
    expect(unusual(steady.slice(1), 400)).toBeNull()
  })
  it('projects a target from the days gone by, once the month is old enough', () => {
    expect(pace(10, 100, at('2026-04-03T00:00:00'))).toBeNull()
    expect(pace(10, 100, at('2026-04-10T00:00:00'))).toEqual({ projected: 30, behind: true })
    expect(pace(33, 100, at('2026-04-10T00:00:00'))).toEqual({ projected: 99, behind: false })
  })
})
