import type { Row } from '@app/db'
import { Inject, Injectable } from '@nestjs/common'
import { PaymentsService } from '../billing/payments.service.ts'
import { TestProvider } from '../billing/providers.ts'
import { hashToken } from '../identity/identity.service.ts'
import { Clock, Db, must, NotFound, recordEvent, RuleError } from '../shared/core.ts'

export interface Visitor { customerId: string; partnerId: string }
export const CHANNELS = ['email', 'phone', 'whatsapp'] as const

/** What a customer can do from their private link. A link opens only what was bought through one partner. */
@Injectable()
export class PortalService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(PaymentsService) private payments: PaymentsService, @Inject(TestProvider) private test: TestProvider) {}

  async visitor(token: string): Promise<Visitor> {
    const l = await this.db.system((tx) => tx.row(`SELECT customer_id, partner_org_id FROM core.customer_links WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2`, [hashToken(token), this.clock.now()]))
    if (!l) throw new NotFound('Page')
    return { customerId: l.customer_id, partnerId: l.partner_org_id }
  }

  /** `invoice` must come from the customer's own view. */
  async pay(invoice: Row): Promise<{ result: string }> {
    if (!this.test.enabled) throw new RuleError('Online payment is not available yet. Please pay by bank transfer.')
    if (invoice.status !== 'open') throw new RuleError('This invoice does not need a payment')
    const { body, signature } = this.test.charge(invoice.id, invoice.total_minor, invoice.currency)
    return this.accept(body, { 'x-signature': signature })
  }
  async accept(body: Buffer, headers: Record<string, string | string[] | undefined>): Promise<{ result: string }> {
    return { result: await this.payments.receive({ provider: this.test.name, ...this.test.readWebhook(body, headers) }, 'customer') }
  }

  async rateOrder(orderId: string, stars: number, comment?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const o = await must(tx.row(`SELECT delivered_at, opportunity_id FROM core.orders WHERE id = $1`, [orderId]), 'Order')
      if (!o.delivered_at) throw new RuleError('You can rate this once it is delivered')
      if (!(await tx.row(`INSERT INTO core.ratings (order_id, stars, comment, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING order_id`, [orderId, stars, comment ?? null, this.clock.now()]))) throw new RuleError('You have already rated this')
      // The comment is free text, so only the platform reads it.
      await recordEvent(tx, 'customer', { type: 'order.rated', subject: ['order', orderId], opportunityId: o.opportunity_id, visibleTo: ['partner', 'supplier'], summary: `Customer rated ${stars} out of 5`, details: { comment } })
    })
  }

  async setConsent(v: Visitor, choices: Partial<Record<(typeof CHANNELS)[number], boolean>>): Promise<void> {
    await this.db.system(async (tx) => {
      for (const channel of CHANNELS) if (choices[channel] !== undefined) await tx.rows(`INSERT INTO core.consents (customer_id, partner_org_id, channel, allowed, given_by, at) VALUES ($1, $2, $3, $4, 'customer', $5)`, [v.customerId, v.partnerId, channel, choices[channel], this.clock.now()])
      await recordEvent(tx, 'customer', { type: 'customer.consent_changed', subject: ['customer', v.customerId], partnerOrgId: v.partnerId, summary: 'Customer changed how they may be contacted', details: choices })
    })
  }
}
