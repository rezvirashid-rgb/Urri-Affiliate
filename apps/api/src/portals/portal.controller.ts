import type { Tx } from '@app/db'
import { Controller, Get, HttpCode, Inject, Ip, Param, Post, Put, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import { priority, Upload } from '../account/account.controller.ts'
import { TestProvider } from '../billing/providers.ts'
import { OrdersService } from '../billing/orders.service.ts'
import { QuotesService } from '../billing/quotes.service.ts'
import { CrmService } from '../crm/crm.service.ts'
import { PortalService, type Visitor } from '../customers/portal.service.ts'
import { FilesService } from '../files/files.service.ts'
import { DemosService } from '../pipeline/demos.service.ts'
import { Db, must } from '../shared/core.ts'
import { Id, Input, limit, optionalText, Public, text, uuid } from '../shared/http.ts'
import { TicketsService } from '../support/tickets.service.ts'
import { Enquiry } from './customer.controller.ts'
import { sendCalendar } from './work.controller.ts'

const Rating = z.object({ stars: z.number().int().min(1).max(5), comment: optionalText(1000) })
const Request = z.object({ kind: z.enum(['support', 'expansion', 'renewal', 'privacy', 'other']), subject: text(200), body: text(5000), priority, orderId: uuid.optional(), dealId: uuid.optional() })
const Consent = z.object({ email: z.boolean().optional(), phone: z.boolean().optional(), whatsapp: z.boolean().optional() })

/** The customer's private page. The link is the key, and every record is looked up through the customer's own views first. */
@Public() @Controller('portal/:token')
export class PortalController {
  constructor(@Inject(Db) private db: Db, @Inject(PortalService) private portal: PortalService, @Inject(QuotesService) private quotes: QuotesService, @Inject(DemosService) private demos: DemosService, @Inject(OrdersService) private orders: OrdersService,
    @Inject(FilesService) private files: FilesService, @Inject(TicketsService) private tickets: TicketsService, @Inject(CrmService) private crm: CrmService, @Inject(TestProvider) private test: TestProvider) {}

  private view<T>(v: Visitor, work: (tx: Tx) => Promise<T>) { return this.db.run({ as: 'customer', ...v }, work) }
  /** The link and the record must belong together before anything is read or changed. */
  private async own(token: string, view: 'quotes' | 'demos' | 'account_orders' | 'account_invoices' | 'onboarding_steps' | 'files' | 'tickets' | 'deals', id: string, what: string) {
    const v = await this.portal.visitor(token)
    return { v, row: await must(this.view(v, (tx) => tx.row(`SELECT * FROM customer_api.${view} WHERE id = $1`, [id])), what) }
  }

  @Get() async home(@Param('token') token: string) {
    return this.view(await this.portal.visitor(token), async (tx) => ({
      deals: await tx.rows(`SELECT * FROM customer_api.deals ORDER BY created_at DESC`), demos: await tx.rows(`SELECT * FROM customer_api.demos ORDER BY coalesce(starts_at, 'infinity') DESC`), quotes: await tx.rows(`SELECT * FROM customer_api.quotes ORDER BY sent_at DESC`),
      orders: await tx.rows(`SELECT * FROM customer_api.account_orders ORDER BY created_at DESC`), invoices: await tx.rows(`SELECT * FROM customer_api.account_invoices ORDER BY created_at DESC`), steps: await tx.rows(`SELECT * FROM customer_api.onboarding_steps ORDER BY order_id, position`),
      files: await tx.rows(`SELECT * FROM customer_api.files ORDER BY created_at DESC`), tickets: await tx.rows(`SELECT * FROM customer_api.tickets ORDER BY created_at DESC`), consents: await tx.rows(`SELECT * FROM customer_api.consents`),
      products: await tx.rows(`SELECT slug, name FROM customer_api.products ORDER BY name`), testPayments: this.test.enabled,
    }))
  }

  @Get('quotes/:id') async quote(@Param('token') token: string, @Id() id: string) {
    const { row } = await this.own(token, 'quotes', id, 'Quote')
    await this.quotes.viewed(id)
    return row
  }
  @Post('quotes/:id/accept') @HttpCode(200) async accept(@Param('token') token: string, @Ip() ip: string, @Id() id: string, @Input(z.object({ name: text(120), title: text(120), agree: z.literal(true, 'Confirm that you accept the quote') })) b: { name: string; title: string }) {
    await this.own(token, 'quotes', id, 'Quote')
    return this.quotes.accept(id, { name: b.name, title: b.title, from: ip })
  }
  @Post('quotes/:id/decline') @HttpCode(204) async decline(@Param('token') token: string, @Id() id: string, @Input(z.object({ reason: text(1000) })) b: { reason: string }) { await this.own(token, 'quotes', id, 'Quote'); await this.quotes.decline(id, b.reason) }

  @Get('invoices/:id') async invoice(@Param('token') token: string, @Id() id: string) {
    const { v, row } = await this.own(token, 'account_invoices', id, 'Invoice')
    return { invoice: row, order: await this.view(v, (tx) => tx.row(`SELECT o.*, d.customer_name FROM customer_api.account_orders o JOIN customer_api.deals d ON d.id = o.opportunity_id WHERE o.id = $1`, [row.order_id])), testPayments: this.test.enabled }
  }
  @Post('invoices/:id/pay') @HttpCode(200) async pay(@Param('token') token: string, @Id() id: string) { return this.portal.pay((await this.own(token, 'account_invoices', id, 'Invoice')).row) }

  @Get('demos/:id/calendar') async calendar(@Param('token') token: string, @Id() id: string, @Res() res: Response) { const { row } = await this.own(token, 'demos', id, 'Demo'); sendCalendar(res, await must(Promise.resolve(row.starts_at ? row : undefined), 'Scheduled demo')) }
  @Post('demos/:id/rating') @HttpCode(204) async rateDemo(@Param('token') token: string, @Id() id: string, @Input(Rating) b: z.infer<typeof Rating>) { await this.own(token, 'demos', id, 'Demo'); await this.demos.rate(id, b.stars, b.comment) }
  @Post('orders/:id/rating') @HttpCode(204) async rateOrder(@Param('token') token: string, @Id() id: string, @Input(Rating) b: z.infer<typeof Rating>) { await this.own(token, 'account_orders', id, 'Order'); await this.portal.rateOrder(id, b.stars, b.comment) }
  @Post('steps/:id/done') @HttpCode(204) async step(@Param('token') token: string, @Id() id: string) { const { row } = await this.own(token, 'onboarding_steps', id, 'Step'); await must(Promise.resolve(row.yours ? row : undefined), 'Step'); await this.orders.finishStep('customer', id) }

  @Post('deals/:id/files') async upload(@Param('token') token: string, @Id() id: string, @Input(Upload.extend({ purpose: z.enum(['requirement', 'purchase_order', 'contract', 'nda', 'other']) })) b: z.infer<typeof Upload> & { purpose: 'requirement' | 'purchase_order' | 'contract' | 'nda' | 'other' }) {
    const { v } = await this.own(token, 'deals', id, 'Project')
    limit(`upload:${v.customerId}`, 30, 60)
    return this.files.addToDeal({ customer: true }, id, b, b.purpose, ['partner', 'supplier'])
  }
  @Get('files/:id') async file(@Param('token') token: string, @Id() id: string, @Res() res: Response) { const { row } = await this.own(token, 'files', id, 'File'); this.files.send(res, await this.files.open(id, async () => row)) }

  @Post('tickets') async open(@Param('token') token: string, @Input(Request) b: z.infer<typeof Request>) { const v = await this.portal.visitor(token); limit(`ticket:${v.customerId}`, 20, 60); return this.tickets.open({ kind: 'customer', customerId: v.customerId, partnerOrgId: v.partnerId }, b) }
  @Get('tickets/:id') async ticket(@Param('token') token: string, @Id() id: string) {
    const { v, row } = await this.own(token, 'tickets', id, 'Request')
    return { ticket: row, messages: await this.view(v, (tx) => tx.rows(`SELECT * FROM customer_api.ticket_messages WHERE ticket_id = $1 ORDER BY created_at`, [id])) }
  }
  @Post('tickets/:id/messages') async reply(@Param('token') token: string, @Id() id: string, @Input(z.object({ body: text(5000) })) b: { body: string }) { const v = await this.portal.visitor(token); return this.tickets.reply({ kind: 'customer', customerId: v.customerId, partnerOrgId: v.partnerId }, id, b.body) }

  @Put('consents') @HttpCode(204) async consents(@Param('token') token: string, @Input(Consent) b: z.infer<typeof Consent>) { await this.portal.setConsent(await this.portal.visitor(token), b) }
  /** An existing customer recommends a product to another business. */
  @Post('referrals') async refer(@Param('token') token: string, @Input(Enquiry) b: z.infer<typeof Enquiry>) { const v = await this.portal.visitor(token); limit(`refer:${v.customerId}`, 10, 60); return this.crm.enquire(b.product, b, { customerId: v.customerId, partnerOrgId: v.partnerId }) }
}
