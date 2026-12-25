import { afterEach, describe, expect, it, vi } from 'vitest'
import { CALENDARS } from '../src/booking/calendars.ts'

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
const at = (dateTime: string) => ({ dateTime, timeZone: 'UTC' })

describe('the Microsoft calendar, against a stand-in', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reads every page of busy times and leaves out free ones', async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      return asked.length === 1
        ? json({ value: [{ start: at('2027-01-04T09:00:00.0000000'), end: at('2027-01-04T10:00:00.0000000'), showAs: 'busy' }, { start: at('2027-01-04T11:00:00.0000000'), end: at('2027-01-04T12:00:00.0000000'), showAs: 'free' }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendarView?$skip=500' })
        : json({ value: [{ start: at('2027-01-05T09:00:00.0000000'), end: at('2027-01-05T09:30:00.0000000'), showAs: 'tentative' }] })
    })
    expect(await CALENDARS.microsoft.busy('t', '2027-01-04T00:00:00Z', '2027-01-08T00:00:00Z')).toEqual([
      { start: '2027-01-04T09:00:00.000Z', end: '2027-01-04T10:00:00.000Z' }, { start: '2027-01-05T09:00:00.000Z', end: '2027-01-05T09:30:00.000Z' }])
    expect(asked).toHaveLength(2)
  })

  it('writes, changes and removes a meeting', async () => {
    const sent: Array<{ url: string; method: string; body?: any }> = []
    vi.stubGlobal('fetch', async (url: string, init: any) => { sent.push({ url, method: init.method, body: init.body && JSON.parse(init.body) }); return init.method === 'DELETE' ? new Response(null, { status: 204 }) : json({ id: 'ev9' }) })
    const event = { title: 'Demo', start: '2027-01-04T09:00:00.000Z', end: '2027-01-04T09:30:00.000Z', details: 'People Desk' }
    expect(await CALENDARS.microsoft.write('t', null, event)).toBe('ev9')
    await CALENDARS.microsoft.write('t', 'ev9', event)
    await CALENDARS.microsoft.write('t', 'ev9', null)
    expect(sent.map((s) => s.method)).toEqual(['POST', 'PATCH', 'DELETE'])
    expect(sent[0]!.body.start).toEqual({ dateTime: '2027-01-04T09:00:00.000', timeZone: 'UTC' })
  })
})
