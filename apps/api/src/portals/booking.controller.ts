import { Query as NestQuery } from '@nestjs/common'
import { CalendarService } from '../booking/calendar.service.ts'
import type { Provider } from '../booking/calendars.ts'
import { Controller, Delete, Get, HttpCode, Inject, Ip, Param, Post, Put, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import { BookingService } from '../booking/booking.service.ts'
import { type Actor, Clock, Db, NotFound } from '../shared/core.ts'
import { Audience, Can, country, day, email, Id, Input, link, Me, optionalText, Public, text } from '../shared/http.ts'
import { Booking, NewTime, sendCalendar } from './work.controller.ts'
import { limit } from '../shared/limits.ts'

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, 'Use a time such as 09:30').transform((v) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3)))
const Hours = z.object({
  timeZone: text(60), kinds: z.array(z.enum(['demo', 'call', 'setup', 'review'])).default([]), meetingLink: link.optional(), noticeHours: z.number().int().min(0).max(336).default(12), bufferMinutes: z.number().int().min(0).max(120).default(10),
  hours: z.array(z.object({ weekday: z.number().int().min(0).max(6), from: clock, to: clock })).max(14).default([]),
})
const PublicBooking = Booking.extend({ product: text(120), companyName: text(200), country, contactName: text(120), contactEmail: email, code: optionalText(40), consent: z.literal(true, 'Please confirm that we may contact you') })
const Off = z.object({ from: day, to: day, note: optionalText(200) })

/** Free times, and bookings by visitors. A booked meeting is opened with the long key from its email. */
@Controller('public')
export class PublicBookingController {
  constructor(@Inject(BookingService) private booking: BookingService) {}
  @Public() @Get('times') async times(@Ip() ip: string) { await limit(`times:${ip}`, 120, 60); return this.booking.times() }
  @Public() @Post('bookings') async book(@Ip() ip: string, @Input(PublicBooking) b: z.infer<typeof PublicBooking>) { await limit(`booking:${ip}`, 10, 60); return this.booking.fromEnquiry(b.product, b, b, { code: b.code }) }

  private async find(ip: string, key: string) {
    await limit(`meeting:${ip}`, 120, 60)
    if (!/^[0-9a-f]{64}$/.test(key)) throw new NotFound('Meeting')
    return this.booking.byKey(key)
  }
  @Public() @Get('meetings/:key') async meeting(@Ip() ip: string, @Param('key') key: string) {
    const m = await this.find(ip, key)
    return { ref: m.ref, kind: m.kind, product_name: m.product_name, status: m.status, mode: m.mode, starts_at: m.starts_at, minutes: m.minutes, place: m.place, meeting_link: m.meeting_link }
  }
  @Public() @Post('meetings/:key/move') @HttpCode(204) async move(@Ip() ip: string, @Param('key') key: string, @Input(NewTime) b: z.infer<typeof NewTime>) { await this.booking.move('customer', (await this.find(ip, key)).id, b.startsAt, b.timeZone) }
  @Public() @Post('meetings/:key/cancel') @HttpCode(204) async cancel(@Ip() ip: string, @Param('key') key: string) { await this.booking.cancel((await this.find(ip, key)).id) }
  @Public() @Get('meetings/:key/calendar') async calendar(@Ip() ip: string, @Param('key') key: string, @Res() res: Response) { const m = await this.find(ip, key); if (!m.starts_at) throw new NotFound('Time'); sendCalendar(res, m) }
}

/** Each person in the team keeps their own hours. */
@Audience('platform') @Controller('desk/calendar')
export class CalendarController {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(BookingService) private booking: BookingService, @Inject(CalendarService) private external: CalendarService) {}
  @Get('external') links(@Me() me: Actor) { return this.external.mine(me.userId) }
  @Get('external/:provider/url') async consent(@Param('provider') provider: string, @NestQuery('state') state = '') { return { url: this.external.url(provider as Provider, state) } }
  @Post('external/:provider') @HttpCode(204) connect(@Me() me: Actor, @Param('provider') provider: string, @Input(z.object({ code: z.string().min(1).max(2000) })) b: { code: string }) { return this.external.connect(me.userId, provider as Provider, b.code) }
  @Delete('external') @HttpCode(204) disconnect(@Me() me: Actor) { return this.external.disconnect(me.userId) }
  @Get() mine(@Me() me: Actor) {
    return this.db.system(async (tx) => ({
      calendar: await tx.row(`SELECT * FROM core.staff_calendars WHERE user_id = $1`, [me.userId]) ?? null, hours: await tx.rows(`SELECT weekday, from_minute, to_minute FROM core.staff_hours WHERE user_id = $1 ORDER BY weekday, from_minute`, [me.userId]),
      off: await tx.rows(`SELECT id, starts_at, ends_at, note FROM core.time_off WHERE user_id = $1 AND ends_at > $2 ORDER BY starts_at`, [me.userId, this.clock.now()]),
      team: await tx.rows(`SELECT u.name, c.time_zone, (SELECT coalesce(sum(h.to_minute - h.from_minute), 0)::int FROM core.staff_hours h WHERE h.user_id = u.id) AS minutes, (SELECT count(*)::int FROM core.demos d WHERE d.presenter_id = u.id AND upper(d.busy) > $2) AS planned
        FROM core.memberships m JOIN core.users u ON u.id = m.user_id LEFT JOIN core.staff_calendars c ON c.user_id = u.id WHERE m.org_id = $1 ORDER BY u.name`, [me.orgId, this.clock.now()]),
    }))
  }
  @Put() @HttpCode(204) save(@Me() me: Actor, @Input(Hours) b: z.infer<typeof Hours>) { return this.booking.saveHours(me, b) }
  @Post('off') off(@Me() me: Actor, @Input(Off) b: z.infer<typeof Off>) { return this.booking.addTimeOff(me, b.from, b.to, b.note) }
  @Delete('off/:id') @HttpCode(204) back(@Me() me: Actor, @Id() id: string) { return this.booking.removeTimeOff(me, id) }
}

/** A partner's meetings: with their customers, and with our team. */
@Audience('partner') @Controller('partner/meetings')
export class PartnerMeetingsController {
  constructor(@Inject(Db) private db: Db, @Inject(BookingService) private booking: BookingService) {}
  @Get() async list(@Me() me: Actor) {
    return { meetings: await this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => tx.rows(`SELECT * FROM partner_api.demos ORDER BY coalesce(starts_at, created_at) DESC LIMIT 200`)), times: await this.booking.times() }
  }
  @Post() @Can('deals') book(@Me() me: Actor, @Input(Booking) b: z.infer<typeof Booking>) { return this.booking.withTeam(me, b) }
}
