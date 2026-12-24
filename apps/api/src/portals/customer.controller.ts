import { Controller, Get, HttpCode, Inject, Param, Post, type RawBodyRequest, Req } from '@nestjs/common'
import type { Request } from 'express'
import { PaymentsService } from '../billing/payments.service.ts'
import { TestProvider } from '../billing/providers.ts'
import { hashToken } from '../identity/identity.service.ts'
import { Db, must, NotFound, RuleError } from '../shared/core.ts'
import { Id, Public } from '../shared/http.ts'

/** The public storefront and the customer's private order page. Reads use the app_customer role. */
@Public() @Controller()
export class CustomerController {
  constructor(@Inject(Db) private db: Db, @Inject(PaymentsService) private payments: PaymentsService, @Inject(TestProvider) private test: TestProvider) {}

  @Get('health') async health() { await this.db.system((tx) => tx.row('SELECT 1')); return { ok: true } }
  @Get('public/products') products() { return this.db.run({ as: 'customer' }, (tx) => tx.rows(`SELECT * FROM customer_api.products ORDER BY name`)) }

  @Get('pay/:token') async order(@Param('token') token: string) {
    const orderId = await this.orderFor(token)
    return this.db.run({ as: 'customer', orderId }, async (tx) => ({
      order: await must(tx.row(`SELECT * FROM customer_api.orders`), 'Order'), invoices: await tx.rows(`SELECT * FROM customer_api.invoices ORDER BY period_no DESC`), testPayments: this.test.enabled,
    }))
  }

  @Post('pay/:token/invoices/:id') @HttpCode(200) async pay(@Param('token') token: string, @Id() id: string) {
    const orderId = await this.orderFor(token)
    if (!this.test.enabled) throw new RuleError('Online payment is not available yet. Please pay by bank transfer.')
    const invoice = await must(this.db.run({ as: 'customer', orderId }, (tx) => tx.row(`SELECT * FROM customer_api.invoices WHERE id = $1`, [id])), 'Invoice')
    if (invoice.status !== 'open') throw new RuleError('This invoice does not need a payment')
    const { body, signature } = this.test.charge(invoice.id, invoice.total_minor, invoice.currency)
    return this.accept(body, { 'x-signature': signature })
  }

  @Post('webhooks/test') @HttpCode(200) webhook(@Req() req: RawBodyRequest<Request>) { return this.accept(req.rawBody ?? Buffer.alloc(0), req.headers) }

  private async accept(body: Buffer, headers: Record<string, string | string[] | undefined>) {
    return { result: await this.payments.receive({ provider: this.test.name, ...this.test.readWebhook(body, headers) }, 'customer') }
  }
  private async orderFor(token: string): Promise<string> {
    const o = await this.db.system((tx) => tx.row(`SELECT id FROM core.orders WHERE customer_token_hash = $1`, [hashToken(token)]))
    if (!o) throw new NotFound('Order')
    return o.id
  }
}
