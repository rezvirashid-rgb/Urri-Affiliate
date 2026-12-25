import { docusignReady } from '../files/docusign.ts'
import { SigningService } from '../files/signing.service.ts'
import { Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Post, Put, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import { Upload } from '../account/account.controller.ts'
import { OrdersService } from '../billing/orders.service.ts'
import { QuotesService } from '../billing/quotes.service.ts'
import { FilesService } from '../files/files.service.ts'
import { BookingService } from '../booking/booking.service.ts'
import { calendarFile } from '../booking/meeting.ts'
import { DemosService } from '../pipeline/demos.service.ts'
import { PipelineService } from '../pipeline/pipeline.service.ts'
import { type Actor, Db, must } from '../shared/core.ts'
import { amount, Audience, bps, Can, Id, Input, link, Me, optionalText, text, uuid, when } from '../shared/http.ts'

const quantity = z.number().int().min(1).max(1_000_000)
const Demo = z.object({ mode: z.enum(['online', 'in_person']), attendees: text(500), focus: text(), preferredTimes: optionalText(500), slotId: uuid.optional() })
const Plan = z.object({ startsAt: when, minutes: z.number().int().min(10).max(480), meetingLink: link.optional(), place: optionalText(300), presenterId: uuid.optional() })
const Result = z.object({ attended: text(500), outcome: text(), questions: optionalText(), nextStep: optionalText(500), recordingLink: link.optional() })
const Slot = z.object({ offerId: uuid, startsAt: when, minutes: z.number().int().min(10).max(480), mode: z.enum(['online', 'in_person']), place: optionalText(300) })
const Quote = z.object({
  quantity, options: z.array(z.object({ id: uuid, quantity })).max(30).default([]), discountBps: bps.max(9000).default(0), scope: text(5000), terms: text(5000), validDays: z.number().int().min(1).max(180).default(30),
  unitPrice: amount.optional(), taxBps: bps.optional(), overrideReason: optionalText(500),
  custom: z.array(z.object({ name: text(200), quantity, unitPrice: amount, unitNet: amount.optional(), recurring: z.boolean().default(false) })).max(20).optional(),
})
export const Booking = z.object({ kind: z.enum(['demo', 'call', 'setup', 'review']), startsAt: when, timeZone: text(60), note: optionalText(1000), phone: optionalText(40) })
export const NewTime = z.object({ startsAt: when, timeZone: text(60) })
const DealFile = Upload.extend({ purpose: z.enum(['requirement', 'proposal', 'contract', 'purchase_order', 'nda', 'other']), visibleTo: z.array(z.enum(['partner', 'customer'])).max(2).default([]) })

/** Work on a deal that partners and the desk share. Each service checks what the caller's side may do. */
@Audience('partner', 'platform') @Controller('work')
export class WorkController {
  constructor(@Inject(Db) private db: Db, @Inject(PipelineService) private pipeline: PipelineService, @Inject(DemosService) private demos: DemosService, @Inject(QuotesService) private quotes: QuotesService,
    @Inject(OrdersService) private orders: OrdersService, @Inject(FilesService) private files: FilesService, @Inject(BookingService) private booking: BookingService, @Inject(SigningService) private signing: SigningService) {}

  @Put('deals/:id/people') @Can('deals') @HttpCode(204) assign(@Me() me: Actor, @Id() id: string, @Input(z.object({ ownerId: uuid.optional(), technicalId: uuid.optional() })) b: { ownerId?: string; technicalId?: string }) { return this.pipeline.assign(me, id, b) }
  @Get('deals/:id/signatures') async signatures(@Me() me: Actor, @Id() id: string) { this.ours(me); return { ready: docusignReady(), requests: await this.signing.of(id) } }
  @Post('deals/:id/signatures') @Can('deals') async sign(@Me() me: Actor, @Id() id: string, @Input(Upload) b: z.infer<typeof Upload>) { this.ours(me); await this.signing.send(me, id, b) }
  private ours(me: Actor) { if (me.kind !== 'platform') throw new ForbiddenException('Only the platform team sends documents for signature') }
  @Post('deals/:id/files') @Can('deals') async file(@Me() me: Actor, @Id() id: string, @Input(DealFile) b: z.infer<typeof DealFile>) {
    await this.pipeline.authorize(me, id)
    return this.files.addToDeal(me, id, b, b.purpose, b.visibleTo)
  }

  @Post('deals/:id/demos') @Can('deals') demo(@Me() me: Actor, @Id() id: string, @Input(Demo) b: z.infer<typeof Demo>) { return this.demos.request(me, id, b) }
  @Post('deals/:id/bookings') @Can('deals') async book(@Me() me: Actor, @Id() id: string, @Input(Booking.extend({ attendees: optionalText(500) })) b: z.infer<typeof Booking> & { attendees?: string }) { await this.pipeline.authorize(me, id); return this.booking.forDeal(me, id, b) }
  @Post('demos/:id/move') @Can('deals') @HttpCode(204) async move(@Me() me: Actor, @Id() id: string, @Input(NewTime) b: z.infer<typeof NewTime>) {
    if (me.kind === 'partner') await must(this.db.run({ as: 'partner', orgId: me.orgId, userId: me.userId }, (tx) => tx.row(`SELECT 1 FROM partner_api.demos WHERE id = $1`, [id])), 'Meeting')
    await this.booking.move(me, id, b.startsAt, b.timeZone)
  }
  @Post('demos/:id/schedule') @Can('deals') @HttpCode(204) schedule(@Me() me: Actor, @Id() id: string, @Input(Plan) b: z.infer<typeof Plan>) { return this.demos.schedule(me, id, b) }
  @Post('demos/:id/confirm') @Can('deals') @HttpCode(204) confirm(@Me() me: Actor, @Id() id: string) { return this.demos.confirm(me, id) }
  @Post('demos/:id/complete') @Can('deals') @HttpCode(204) complete(@Me() me: Actor, @Id() id: string, @Input(Result) b: z.infer<typeof Result>) { return this.demos.complete(me, id, b) }
  @Post('demos/:id/close') @Can('deals') @HttpCode(204) close(@Me() me: Actor, @Id() id: string, @Input(z.object({ status: z.enum(['no_show', 'cancelled']), reason: text(500) })) b: { status: 'no_show' | 'cancelled'; reason: string }) { return this.demos.close(me, id, b.status, b.reason) }
  @Get('demos/:id/calendar') async calendar(@Me() me: Actor, @Id() id: string, @Res() res: Response) {
    const m = me.kind === 'platform'
      ? await this.db.system((tx) => tx.row(`SELECT m.*, p.name AS product_name FROM core.demos m LEFT JOIN core.opportunities o ON o.id = m.opportunity_id LEFT JOIN core.products p ON p.id = coalesce(m.product_id, o.product_id) WHERE m.id = $1`, [id]))
      : await this.db.run({ as: me.kind, orgId: me.orgId, userId: me.userId }, (tx) => tx.row(`SELECT * FROM partner_api.demos WHERE id = $1`, [id]))
    sendCalendar(res, await must(Promise.resolve(m?.starts_at ? m : undefined), 'Scheduled demo'))
  }
  @Post('demo-slots') @Audience('platform') @HttpCode(204) slot(@Me() me: Actor, @Input(Slot) b: z.infer<typeof Slot>) { return this.demos.addSlot(me, b) }
  @Delete('demo-slots/:id') @Audience('platform') @HttpCode(204) cancelSlot(@Id() id: string) { return this.demos.cancelSlot(id) }

  @Post('deals/:id/quotes') @Can('deals') quote(@Me() me: Actor, @Id() id: string, @Input(Quote) b: z.infer<typeof Quote>) { return this.quotes.create(me, id, b) }
  @Post('quotes/:id/send') @Can('deals') @HttpCode(200) send(@Me() me: Actor, @Id() id: string) { return this.quotes.send(me, id) }

  @Post('steps/:id/done') @Audience('platform') @HttpCode(204) step(@Me() me: Actor, @Id() id: string) { return this.orders.finishStep(me, id) }
}
export function sendCalendar(res: Response, m: Parameters<typeof calendarFile>[0]): void {
  res.set({ 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `attachment; filename="${m.ref}.ics"` }).send(calendarFile(m, process.env.PLATFORM_NAME ?? 'the platform'))
}
