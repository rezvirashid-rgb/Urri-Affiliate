import { formatMoney } from '@app/domain'
import type { Tx } from '@app/db'
import { Controller, Get, HttpCode, Inject, Ip, Post, Put, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import { priority, Upload } from '../account/account.controller.ts'
import { CheckoutService } from '../billing/checkout.service.ts'
import { waysToPay } from '../billing/gateways.ts'
import { TestProvider } from '../billing/providers.ts'
import { PayBy } from './customer.controller.ts'
import { OrdersService } from '../billing/orders.service.ts'
import { QuotesService } from '../billing/quotes.service.ts'
import { ConversationsService, type CustomerWriter } from '../conversations/conversations.service.ts'
import { CrmService } from '../crm/crm.service.ts'
import { PortalService, type Visitor } from '../customers/portal.service.ts'
import { FilesService } from '../files/files.service.ts'
import { DemosService } from '../pipeline/demos.service.ts'
import { Db, must } from '../shared/core.ts'
import { Id, Input, Key, type PortalKey, optionalText, Public, text, uuid } from '../shared/http.ts'
import { TicketsService } from '../support/tickets.service.ts'
import { Enquiry } from './customer.controller.ts'
import { BookingService } from '../booking/booking.service.ts'
import { Booking, NewTime, sendCalendar } from './work.controller.ts'
import { limit } from '../shared/limits.ts'

const Rating = z.object({ stars: z.number().int().min(1).max(5), comment: optionalText(1000) })
const Request = z.object({ kind: z.enum(['support', 'expansion', 'change', 'cancel', 'renewal', 'privacy', 'other']), subject: text(200), body: text(5000), priority, orderId: uuid.optional(), dealId: uuid.optional() })
  .refine((r) => r.orderId || (r.kind !== 'change' && r.kind !== 'cancel'), { path: ['orderId'], message: 'Choose the order' })
const More = z.object({ quantity: z.number().int().min(1).max(100_000) , optionId: z.uuid().optional() })
const Consent = z.object({ email: z.boolean().optional(), phone: z.boolean().optional(), whatsapp: z.boolean().optional() })

/** The customer's own pages. A private link or the customer's account is the key, and every record is looked up through the customer's own views first. */
@Public() @Controller('portal/:token')
export class PortalController {
  constructor(@Inject(Db) private db: Db, @Inject(PortalService) private portal: PortalService, @Inject(QuotesService) private quotes: QuotesService, @Inject(DemosService) private demos: DemosService, @Inject(OrdersService) private orders: OrdersService,
    @Inject(FilesService) private files: FilesService, @Inject(TicketsService) private tickets: TicketsService, @Inject(CrmService) private crm: CrmService, @Inject(CheckoutService) private checkout: CheckoutService, @Inject(TestProvider) private test: TestProvider, @Inject(ConversationsService) private talks: ConversationsService, @Inject(BookingService) private booking: BookingService) {}

  private view<T>(v: Visitor, work: (tx: Tx) => Promise<T>) { return this.db.run({ as: 'customer', ...v }, work) }
  /** The link and the record must belong together before anything is read or changed. */
  private async own(key: PortalKey, view: 'quotes' | 'demos' | 'account_orders' | 'account_invoices' | 'onboarding_steps' | 'files' | 'tickets' | 'deals' | 'conversations', id: string, what: string) {
    const v = await this.portal.visitor(key)
    return { v, row: await must(this.view(v, (tx) => tx.row(`SELECT * FROM customer_api.${view} WHERE id = $1`, [id])), what) }
  }

  @Get() async home(@Key() key: PortalKey) {
    return this.view(await this.portal.visitor(key), async (tx) => ({
      deals: await tx.rows(`SELECT * FROM customer_api.deals ORDER BY created_at DESC`), demos: await tx.rows(`SELECT * FROM customer_api.demos ORDER BY coalesce(starts_at, 'infinity') DESC`), quotes: await tx.rows(`SELECT * FROM customer_api.quotes ORDER BY sent_at DESC`),
      orders: await tx.rows(`SELECT * FROM customer_api.account_orders ORDER BY created_at DESC`), invoices: await tx.rows(`SELECT * FROM customer_api.account_invoices ORDER BY created_at DESC`), steps: await tx.rows(`SELECT * FROM customer_api.onboarding_steps ORDER BY order_id, position`),
      files: await tx.rows(`SELECT * FROM customer_api.files ORDER BY created_at DESC`), tickets: await tx.rows(`SELECT * FROM customer_api.tickets ORDER BY created_at DESC`), consents: await tx.rows(`SELECT * FROM customer_api.consents`), managers: await tx.rows(`SELECT name FROM customer_api.managers ORDER BY name`),
      conversations: await tx.rows(`SELECT c.*, m.body, m.sender, m.mine FROM customer_api.conversations c JOIN LATERAL (SELECT body, sender, mine FROM customer_api.messages WHERE conversation_id = c.id ORDER BY created_at DESC, seq DESC LIMIT 1) m ON true ORDER BY c.last_at DESC`), products: await tx.rows(`SELECT slug, name FROM customer_api.products ORDER BY name`), testPayments: this.test.enabled,
    }))
  }

  @Get('messages/:id') async conversation(@Key() key: PortalKey, @Id() id: string) {
    const { v, row } = await this.own(key, 'conversations', id, 'Conversation')
    if (v.userId) await this.talks.markRead(id, v.userId)
    return { conversation: row, messages: await this.view(v, (tx) => tx.rows(`SELECT * FROM customer_api.messages WHERE conversation_id = $1 ORDER BY created_at, seq`, [id])) }
  }
  @Post('messages/:id') async answer(@Key() key: PortalKey, @Id() id: string, @Input(z.object({ body: text(5000) })) b: { body: string }) {
    const { v } = await this.own(key, 'conversations', id, 'Conversation')
    await limit(`message:${id}`, 60, 60)
    return this.sent(await this.talks.post(await this.writer(v, `SELECT contact_name, contact_email FROM core.conversations WHERE id = $1`, id), id, b.body))
  }
  /** About a deal. Without a choice, about the newest one. */
  @Post('messages') async write(@Key() key: PortalKey, @Input(z.object({ body: text(5000), dealId: uuid.optional() })) b: { body: string; dealId?: string }) {
    const v = await this.portal.visitor(key)
    const { id } = await must(this.view(v, (tx) => tx.row(`SELECT id FROM customer_api.deals WHERE $1::uuid IS NULL OR id = $1 ORDER BY created_at DESC LIMIT 1`, [b.dealId ?? null])), 'Order')
    await limit(`message:${id}`, 60, 60)
    return this.sent(await this.talks.toDeal(await this.writer(v, `SELECT l.contact_name, l.contact_email FROM core.leads l JOIN core.opportunities o ON o.lead_id = l.id WHERE o.id = $1`, id), id, 'customer', b.body))
  }
  /** Behind a private link, the deal's contact person is the writer. */
  private async writer(v: Visitor, contact: string, id: string): Promise<CustomerWriter> {
    const c = await must(this.db.system((tx) => tx.row(contact, [id])), 'Contact')
    return { kind: 'customer', name: v.userName ?? c.contact_name, email: c.contact_email, userId: v.userId, orgId: v.accountId }
  }
  /** A held text is not mentioned to the customer. */
  private sent = ({ id }: { id: string }) => ({ id })

  @Get('quotes/:id') async quote(@Key() key: PortalKey, @Id() id: string) {
    const { row } = await this.own(key, 'quotes', id, 'Quote')
    await this.quotes.viewed(id)
    return row
  }
  @Post('quotes/:id/accept') @HttpCode(200) async accept(@Key() key: PortalKey, @Ip() ip: string, @Id() id: string, @Input(z.object({ name: text(120), title: text(120), agree: z.literal(true, 'Confirm that you accept the quote') })) b: { name: string; title: string }) {
    await this.own(key, 'quotes', id, 'Quote')
    return this.quotes.accept(id, { name: b.name, title: b.title, from: ip })
  }
  @Post('quotes/:id/decline') @HttpCode(204) async decline(@Key() key: PortalKey, @Id() id: string, @Input(z.object({ reason: text(1000) })) b: { reason: string }) { await this.own(key, 'quotes', id, 'Quote'); await this.quotes.decline(id, b.reason) }

  @Get('invoices/:id') async invoice(@Key() key: PortalKey, @Id() id: string) {
    const { v, row } = await this.own(key, 'account_invoices', id, 'Invoice')
    // Ownership was checked above. The desk's reason for a refund is shown, as it is on the customer's own document.
    const credits = await this.db.system((tx) => tx.rows(`SELECT id, ref, currency, tax_minor, total_minor, reason, created_at FROM core.credit_notes WHERE invoice_id = $1 ORDER BY created_at`, [row.id]))
    return { credits, ways: waysToPay(row.currency), invoice: row, order: await this.view(v, (tx) => tx.row(`SELECT o.*, d.customer_name FROM customer_api.account_orders o JOIN customer_api.deals d ON d.id = o.opportunity_id WHERE o.id = $1`, [row.order_id])), testPayments: this.test.enabled }
  }
  @Post('invoices/:id/pay') @HttpCode(200) async pay(@Key() key: PortalKey, @Id() id: string, @Input(PayBy) b: z.infer<typeof PayBy>) {
    const { row } = await this.own(key, 'account_invoices', id, 'Invoice')
    return b.way ? this.checkout.start(row, b.way, b.back ?? '/') : this.portal.pay(row)
  }

  @Get('demos/:id/calendar') async calendar(@Key() key: PortalKey, @Id() id: string, @Res() res: Response) { const { row } = await this.own(key, 'demos', id, 'Demo'); sendCalendar(res, await must(Promise.resolve(row.starts_at ? row : undefined), 'Scheduled demo')) }
  @Post('demos/:id/move') @HttpCode(204) async moveDemo(@Key() key: PortalKey, @Id() id: string, @Input(NewTime) b: z.infer<typeof NewTime>) { await this.own(key, 'demos', id, 'Meeting'); await this.booking.move('customer', id, b.startsAt, b.timeZone) }
  @Post('demos/:id/cancel') @HttpCode(204) async cancelDemo(@Key() key: PortalKey, @Id() id: string) { await this.own(key, 'demos', id, 'Meeting'); await this.booking.cancel(id) }
  @Post('deals/:id/bookings') async book(@Key() key: PortalKey, @Id() id: string, @Input(Booking) b: z.infer<typeof Booking>) { await this.own(key, 'deals', id, 'Order'); await limit(`booking:${id}`, 20, 60); return this.booking.forDeal('customer', id, b) }
  @Post('demos/:id/rating') @HttpCode(204) async rateDemo(@Key() key: PortalKey, @Id() id: string, @Input(Rating) b: z.infer<typeof Rating>) { await this.own(key, 'demos', id, 'Demo'); await this.demos.rate(id, b.stars, b.comment) }
  @Post('orders/:id/recommend') @HttpCode(204) async recommend(@Key() key: PortalKey, @Id() id: string, @Input(z.object({ score: z.coerce.number().int().min(0).max(10), comment: optionalText(1000) })) b: { score: number; comment?: string }) { await this.own(key, 'account_orders', id, 'Order'); await this.portal.recommend(id, b.score, b.comment) }
  @Post('orders/:id/rating') @HttpCode(204) async rateOrder(@Key() key: PortalKey, @Id() id: string, @Input(Rating) b: z.infer<typeof Rating>) { await this.own(key, 'account_orders', id, 'Order'); await this.portal.rateOrder(id, b.stars, b.comment) }
  /** Where each cancellation and refund stands, with the date of each step. */
  @Get('progress') async progress(@Key() key: PortalKey) {
    const v = await this.portal.visitor(key)
    const mine = await this.view(v, async (tx) => ({ orders: (await tx.rows(`SELECT id FROM customer_api.account_orders`)).map((r) => r.id), invoices: (await tx.rows(`SELECT id FROM customer_api.account_invoices`)).map((r) => r.id) }))
    const addons = await this.db.system((tx) => tx.rows(`SELECT o.id AS order_id, a.id, a.name FROM core.orders o JOIN core.product_options a ON a.product_id = o.product_id AND a.active AND a.recurring WHERE o.id = ANY ($1) ORDER BY a.name`, [mine.orders]))
    const answered = (await this.db.system((tx) => tx.rows(`SELECT order_id FROM core.recommendations WHERE order_id = ANY ($1)`, [mine.orders]))).map((r) => r.order_id as string)
    return this.db.system(async (tx) => {
      const cancellations = await tx.rows(`SELECT t.id, o.ref, t.created_at AS asked, t.first_reply_at AS answered, (SELECT min(e.at) FROM core.domain_events e WHERE e.type = 'order.cancelled' AND e.subject_id = o.id) AS cancelled, t.resolved_at AS closed, t.resolution
        FROM core.tickets t JOIN core.orders o ON o.id = t.order_id WHERE t.kind = 'cancel' AND o.id = ANY ($1) ORDER BY t.created_at DESC`, [mine.orders])
      const refunds = await tx.rows(`SELECT r.id, i.ref, r.amount_minor AS amount, i.currency, r.created_at AS approved, g.state, g.at FROM core.refunds r JOIN core.payments p ON p.id = r.payment_id JOIN core.invoices i ON i.id = p.invoice_id LEFT JOIN core.gateway_refunds g ON g.refund_id = r.id
        WHERE i.id = ANY ($1) ORDER BY r.created_at DESC`, [mine.invoices])
      return {
        answered, addons,
        items: [
          ...cancellations.map((c) => ({ title: `Cancellation of ${c.ref}`, note: c.closed ? c.resolution : null, steps: [['You asked', c.asked], ['We answered', c.answered], ['Order cancelled', c.cancelled], ['Request closed', c.closed]].map(([label, at]) => ({ label, at: at ?? null })) })),
          ...refunds.map((r) => ({ title: `Refund of ${formatMoney(r.amount, r.currency)} on ${r.ref}`, note: r.state === 'failed' ? 'The payment company did not take it. We are sending it another way.' : null,
            steps: [{ label: 'Refund approved', at: r.approved }, ...(r.state ? [{ label: 'Sent to your card or wallet company', at: r.state === 'sent' ? r.at : null }] : [])] })),
        ],
      }
    })
  }
  @Post('orders/:id/more/price') @HttpCode(200) async morePrice(@Key() key: PortalKey, @Id() id: string, @Input(More) b: z.infer<typeof More>) {
    await this.own(key, 'account_orders', id, 'Order')
    const c = await this.orders.moreUsers(id, b.quantity, undefined, b.optionId)
    return { text: `${formatMoney(c.now, c.currency)} now, for ${c.days} of ${c.of} days. From ${c.from.toISOString().slice(0, 10)}, ${formatMoney(c.later, c.currency)} each period for what you add.`, amount: String(c.now) }
  }
  @Post('orders/:id/more') @HttpCode(204) async more(@Key() key: PortalKey, @Id() id: string, @Input(More.extend({ expected: z.string().regex(/^\d{1,15}$/) })) b: { quantity: number; expected: string; optionId?: string }) {
    await this.own(key, 'account_orders', id, 'Order')
    await limit(`more:${id}`, 5, 60)
    await this.orders.moreUsers(id, b.quantity, BigInt(b.expected), b.optionId)
  }
  @Post('steps/:id/done') @HttpCode(204) async step(@Key() key: PortalKey, @Id() id: string) { const { row } = await this.own(key, 'onboarding_steps', id, 'Step'); await must(Promise.resolve(row.yours ? row : undefined), 'Step'); await this.orders.finishStep('customer', id) }

  @Post('deals/:id/files') async upload(@Key() key: PortalKey, @Id() id: string, @Input(Upload.extend({ purpose: z.enum(['requirement', 'purchase_order', 'contract', 'nda', 'other']) })) b: z.infer<typeof Upload> & { purpose: 'requirement' | 'purchase_order' | 'contract' | 'nda' | 'other' }) {
    const { v } = await this.own(key, 'deals', id, 'Project')
    await limit(`upload:${v.accountId ?? v.customerId}`, 30, 60)
    return this.files.addToDeal({ customer: true }, id, b, b.purpose, ['partner'])
  }
  @Get('files/:id') async file(@Key() key: PortalKey, @Id() id: string, @Res() res: Response) { const { row } = await this.own(key, 'files', id, 'File'); this.files.send(res, await this.files.open(id, async () => row)) }

  @Post('tickets') async open(@Key() key: PortalKey, @Input(Request) b: z.infer<typeof Request>) {
    const v = await this.portal.visitor(key)
    await limit(`ticket:${v.accountId ?? v.customerId}`, 20, 60)
    const order = b.orderId ? (await this.own(key, 'account_orders', b.orderId, 'Order')).row : undefined
    if (b.dealId) await this.own(key, 'deals', b.dealId, 'Order')
    const r = await this.portal.relation(v, order?.opportunity_id ?? b.dealId)
    return this.tickets.open({ kind: 'customer', customerId: r.customerId, partnerOrgId: r.partnerId }, { ...b, dealId: r.dealId })
  }
  @Get('tickets/:id') async ticket(@Key() key: PortalKey, @Id() id: string) {
    const { v, row } = await this.own(key, 'tickets', id, 'Request')
    return { ticket: row, messages: await this.view(v, (tx) => tx.rows(`SELECT * FROM customer_api.ticket_messages WHERE ticket_id = $1 ORDER BY created_at`, [id])) }
  }
  @Post('tickets/:id/messages') async reply(@Key() key: PortalKey, @Id() id: string, @Input(z.object({ body: text(5000) })) b: { body: string }) {
    const { v } = await this.own(key, 'tickets', id, 'Request')
    const { opportunity_id: dealId } = await must(this.db.system((tx) => tx.row(`SELECT opportunity_id FROM core.tickets WHERE id = $1`, [id])), 'Request')
    const r = await this.portal.relation(v, dealId)
    return this.tickets.reply({ kind: 'customer', customerId: r.customerId, partnerOrgId: r.partnerId }, id, b.body)
  }

  @Put('consents') @HttpCode(204) async consents(@Key() key: PortalKey, @Input(Consent) b: z.infer<typeof Consent>) { await this.portal.setConsent(await this.portal.visitor(key), b) }
  /** An existing customer recommends a product to another business. */
  @Post('referrals') async refer(@Key() key: PortalKey, @Input(Enquiry) b: z.infer<typeof Enquiry>) {
    const r = await this.portal.relation(await this.portal.visitor(key))
    await limit(`refer:${r.customerId}`, 10, 60)
    return this.crm.enquire(b.product, b, { customerId: r.customerId, partnerOrgId: r.partnerId })
  }
}
