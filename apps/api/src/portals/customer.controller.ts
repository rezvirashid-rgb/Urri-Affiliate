import { QualificationService } from '../catalogue/qualification.service.ts'
import { Controller, Get, HttpCode, Inject, Ip, Param, Post, type RawBodyRequest, Req, Res, HttpException } from '@nestjs/common'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { CheckoutService } from '../billing/checkout.service.ts'
import { waysToPay } from '../billing/gateways.ts'
import { TestProvider } from '../billing/providers.ts'
import { filterChoices, Search, type SearchInput, searchProducts } from '../catalogue/search.ts'
import { PostmarkMail, SignedMail } from '../conversations/mail.ts'
import { MailroomService } from '../conversations/mailroom.service.ts'
import { CrmService } from '../crm/crm.service.ts'
import { PortalService } from '../customers/portal.service.ts'
import { FilesService } from '../files/files.service.ts'
import { hashToken } from '../identity/identity.service.ts'
import { Db, must, NotFound } from '../shared/core.ts'
import { country, email, Id, Input, optionalText, Public, Query, text } from '../shared/http.ts'
import { limit } from '../shared/limits.ts'

export const Enquiry = z.object({
  product: text(120), companyName: text(200), country, website: optionalText(200), contactName: text(120), contactEmail: email, contactPhone: optionalText(40), message: text(), wantsDemo: z.boolean().default(false), wantsQuote: z.boolean().default(false),
  consent: z.literal(true, 'Please confirm that we may contact you'), referralCode: optionalText(20),
})

export const PayBy = z.object({ way: z.string().max(20).optional(), back: z.string().max(300).optional() })

/** The public storefront and the page for one order. Reads use the app_customer role. */
@Public() @Controller()
export class CustomerController {
  constructor(@Inject(Db) private db: Db, @Inject(PortalService) private portal: PortalService, @Inject(CrmService) private crm: CrmService, @Inject(FilesService) private files: FilesService, @Inject(TestProvider) private test: TestProvider,
    @Inject(MailroomService) private mail: MailroomService, @Inject(SignedMail) private signed: SignedMail, @Inject(QualificationService) private qualification: QualificationService,
    @Inject(CheckoutService) private checkout: CheckoutService, @Inject(PostmarkMail) private postmark: PostmarkMail) {}
  /** A certificate can be checked by anyone who has its code. */
  @Get('public/certificates/:ref') async certificate(@Ip() ip: string, @Param('ref') ref: string) { await limit(`cert:${ip}`, 30, 10); return this.qualification.check(ref.slice(0, 40)) }

  /** For an outside monitor. It answers 503 when the database is down or a timed job is failing or has stopped. */
  @Get('health') async health() {
    const late = await this.db.system((tx) => tx.row(`SELECT 1 FROM core.job_runs WHERE failures >= 3 OR ($1 AND last_run < now() - interval '15 minutes') LIMIT 1`, [process.env.SWEEP !== 'off']))
    if (late) throw new HttpException({ message: 'A timed job is failing or has stopped' }, 503)
    return { ok: true }
  }

  @Get('public/products') products(@Query(Search) q: SearchInput) { return this.db.run({ as: 'customer' }, async (tx) => ({ products: await searchProducts(tx, 'customer_api.products', q), ...(await filterChoices(tx, 'customer_api.products')) })) }
  @Get('public/products/:slug') product(@Param('slug') slug: string) {
    return this.db.run({ as: 'customer' }, async (tx) => {
      const product = await must(tx.row(`SELECT * FROM customer_api.products WHERE slug = $1`, [slug]), 'Product')
      return {
        product, content: await tx.rows(`SELECT * FROM customer_api.content WHERE product_id = $1 ORDER BY kind, title`, [product.id]),
        similar: await tx.rows(`SELECT slug, name, summary, category, brand_name, currency, billing, price_minor, price_on_request, product_type, stars, ratings, details FROM customer_api.products WHERE category = $1 AND id <> $2 ORDER BY featured DESC, stars DESC NULLS LAST, name LIMIT 4`, [product.category, product.id]),
      }
    })
  }
  @Get('public/partners') partners(@Query(z.object({ country: z.string().max(2).optional(), industry: z.string().max(60).optional() })) q: { country?: string; industry?: string }) {
    return this.db.run({ as: 'customer' }, async (tx) => ({
      partners: await tx.rows(`SELECT * FROM customer_api.partners WHERE ($1::text IS NULL OR country = $1 OR $1 = ANY (coverage)) AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM unnest(industries) i WHERE lower(i) = lower($2))) ORDER BY verified DESC, stars DESC NULLS LAST, won DESC, name LIMIT 200`, [q.country || null, q.industry || null]),
      industries: (await tx.rows(`SELECT DISTINCT i FROM customer_api.partners, unnest(industries) i ORDER BY i`)).map((r) => r.i),
    }))
  }
  @Get('public/partners/:ref') partner(@Param('ref') ref: string) { return must(this.db.run({ as: 'customer' }, (tx) => tx.row(`SELECT * FROM customer_api.partners WHERE ref = $1`, [ref])), 'Partner') }
  @Get('public/links/:code') async link(@Param('code') code: string, @Ip() ip: string, @Query(z.object({ preview: z.string().optional() })) q: { preview?: string }) {
    const page = await this.db.run({ as: 'customer' }, async (tx) => {
      const l = await tx.row(`SELECT * FROM customer_api.referral_pages WHERE code = $1`, [code])
      if (!l) return undefined
      const product = await must(tx.row(`SELECT * FROM customer_api.products WHERE slug = $1`, [l.slug]), 'Product')
      return { page: l, product, content: await tx.rows(`SELECT * FROM customer_api.content WHERE product_id = $1 ORDER BY kind, title`, [product.id]) }
    })
    // A link that no longer works says why, instead of "not found".
    if (!page) return { broken: await this.whyBroken(code) }
    if (q.preview) return page
    // Reloading the page many times counts only a few visits.
    try { await limit(`visit:${ip}:${code}`, 5, 60); await this.crm.visited(code) } catch { /* a visit that is not counted still shows the page */ }
    return page
  }
  private async whyBroken(code: string): Promise<'unknown' | 'paused' | 'expired' | 'unavailable'> {
    const l = await this.db.system((tx) => tx.row(`SELECT l.active, l.ends_on < current_date AS expired FROM core.referral_links l WHERE l.code = $1`, [code]))
    // Counted as a code that did not work, for the fraud checks.
    if (!l || !l.active || l.expired) await this.crm.visited(code).catch(() => undefined)
    return !l ? 'unknown' : !l.active ? 'paused' : l.expired ? 'expired' : 'unavailable'
  }
  @Post('public/enquiries') async enquire(@Ip() ip: string, @Input(Enquiry.extend({ code: optionalText(40) })) b: z.infer<typeof Enquiry> & { code?: string }) { await limit(`enquiry:${ip}`, 10, 60); return this.crm.enquire(b.product, b, { code: b.code }).then(({ ref }) => ({ ref })) }
  /** Product pictures and published brochures only. */
  @Get('public/files/:id') async file(@Id() id: string, @Res() res: Response) {
    const f = await this.files.open(id, () => this.db.run({ as: 'customer' }, (tx) => tx.row(`SELECT 1 AS ok WHERE EXISTS (SELECT 1 FROM customer_api.products WHERE image_file_id = $1) OR EXISTS (SELECT 1 FROM customer_api.content WHERE file_id = $1)`, [id])))
    res.set('cache-control', 'public, max-age=3600')
    this.files.send(res, f)
  }

  @Get('pay/:token') async order(@Param('token') token: string) {
    const orderId = await this.orderFor(token)
    return this.db.run({ as: 'customer', orderId }, async (tx) => {
      const order = await must(tx.row(`SELECT * FROM customer_api.orders`), 'Order'), invoices = await tx.rows(`SELECT * FROM customer_api.invoices ORDER BY period_no DESC`)
      return { order, invoices, testPayments: this.test.enabled, ways: waysToPay(invoices[0]?.currency ?? '') }
    })
  }
  @Post('pay/:token/invoices/:id') @HttpCode(200) async pay(@Param('token') token: string, @Id() id: string, @Input(PayBy) b: z.infer<typeof PayBy>) {
    const orderId = await this.orderFor(token)
    const invoice = await must(this.db.run({ as: 'customer', orderId }, (tx) => tx.row(`SELECT * FROM customer_api.invoices WHERE id = $1`, [id])), 'Invoice')
    return b.way ? this.checkout.start(invoice, b.way, b.back ?? `/pay/${token}`) : this.portal.pay(invoice)
  }
  @Post('webhooks/email') @HttpCode(200) email(@Req() req: RawBodyRequest<Request>) { return this.mail.receive(this.signed, req.rawBody ?? Buffer.alloc(0), req.headers) }
  @Post('webhooks/email/postmark') @HttpCode(200) postmarked(@Req() req: RawBodyRequest<Request>) { return this.mail.receive(this.postmark, req.rawBody ?? Buffer.alloc(0), req.headers) }
  /** Where a gateway's answer is brought. Nothing in it is believed: the gateway is asked directly. */
  @Post('payments/:attempt') @HttpCode(200) async gatewayAnswer(@Param('attempt') attempt: string, @Input(z.record(z.string().max(100), z.string().max(2000))) seen: Record<string, string>) {
    await limit(`payment:${attempt}`, 30, 15)
    return this.checkout.confirm(attempt, seen)
  }
  @Post('webhooks/test') @HttpCode(200) webhook(@Req() req: RawBodyRequest<Request>) { return this.portal.accept(req.rawBody ?? Buffer.alloc(0), req.headers) }

  private async orderFor(token: string): Promise<string> {
    const o = await this.db.system((tx) => tx.row(`SELECT id FROM core.orders WHERE customer_token_hash = $1`, [hashToken(token)]))
    if (!o) throw new NotFound('Order')
    return o.id
  }
}
