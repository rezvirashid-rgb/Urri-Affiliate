import { addDays } from '@app/domain'
import type { Row } from '@app/db'
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common'
import { PaymentsService } from '../billing/payments.service.ts'
import { TestProvider } from '../billing/providers.ts'
import { hashToken, IdentityService } from '../identity/identity.service.ts'
import { Clock, Db, must, NotFound, openTask, recordEvent, RuleError } from '../shared/core.ts'
import type { PortalKey } from '../shared/http.ts'

/** Someone with a private link for one partner's sales, or a signed-in customer who sees the deals made with their own address. */
export interface Visitor { customerId?: string; partnerId?: string; accountId?: string; userId?: string; userName?: string }
export interface Relation { customerId: string; partnerId: string }
export const CHANNELS = ['email', 'phone', 'whatsapp'] as const

/** What a customer can do from their private link. A link opens only what was bought through one partner. */
@Injectable()
export class PortalService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(PaymentsService) private payments: PaymentsService, @Inject(TestProvider) private test: TestProvider, @Inject(IdentityService) private identity: IdentityService) {}

  async visitor({ token, session }: PortalKey): Promise<Visitor> {
    if (token === 'me') {
      const me = session ? await this.identity.actorFor(session) : undefined
      if (me?.kind !== 'customer') throw new UnauthorizedException('Please sign in')
      return { accountId: me.orgId, userId: me.userId, userName: me.userName }
    }
    const l = await this.db.system((tx) => tx.row(`SELECT customer_id, partner_org_id FROM core.customer_links WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2`, [hashToken(token), this.clock.now()]))
    if (!l) throw new NotFound('Page')
    return { customerId: l.customer_id, partnerId: l.partner_org_id }
  }

  /** The customer record and partner behind one deal. For an account without a choice, the newest deal decides. `dealId` must come from the customer's own view. */
  async relation(v: Visitor, dealId?: string): Promise<Relation & { dealId?: string }> {
    if (v.customerId && v.partnerId) return { customerId: v.customerId, partnerId: v.partnerId, dealId }
    const id = dealId ?? (await must(this.db.run({ as: 'customer', ...v }, (tx) => tx.row(`SELECT id FROM customer_api.deals ORDER BY created_at DESC LIMIT 1`)), 'Order')).id
    const d = await must(this.db.system((tx) => tx.row(`SELECT customer_id, partner_org_id FROM core.opportunities WHERE id = $1`, [id])), 'Order')
    return { customerId: d.customer_id, partnerId: d.partner_org_id, dealId: id }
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

  /** "Would you recommend us", 0 to 10. A low score is something to act on, so it becomes a task. */
  async recommend(orderId: string, score: number, comment?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const o = await must(tx.row(`SELECT o.delivered_at, o.ref, c.name FROM core.orders o JOIN core.customers c ON c.id = o.customer_id WHERE o.id = $1`, [orderId]), 'Order')
      if (!o.delivered_at) throw new RuleError('You can answer once it is delivered')
      const saved = await tx.row(`INSERT INTO core.recommendations (order_id, score, comment, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING order_id`, [orderId, score, comment ?? null, this.clock.now()])
      if (!saved) throw new RuleError('You have already answered for this order')
      if (score <= 6) await openTask(tx, { key: `recommend:${orderId}`, kind: 'low_score', title: `${o.name} gave ${score} out of 10 for ${o.ref}. Ask what went wrong`, dueAt: addDays(this.clock.now(), 2) })
    })
  }

  async rateOrder(orderId: string, stars: number, comment?: string): Promise<void> {
    await this.db.system(async (tx) => {
      const o = await must(tx.row(`SELECT delivered_at, opportunity_id FROM core.orders WHERE id = $1`, [orderId]), 'Order')
      if (!o.delivered_at) throw new RuleError('You can rate this once it is delivered')
      if (!(await tx.row(`INSERT INTO core.ratings (order_id, stars, comment, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING order_id`, [orderId, stars, comment ?? null, this.clock.now()]))) throw new RuleError('You have already rated this')
      // The comment is free text, so only the platform reads it.
      await recordEvent(tx, 'customer', { type: 'order.rated', subject: ['order', orderId], opportunityId: o.opportunity_id, visibleTo: ['partner'], summary: `Customer rated ${stars} out of 5`, details: { comment } })
    })
  }

  async setConsent(v: Visitor, choices: Partial<Record<(typeof CHANNELS)[number], boolean>>): Promise<void> {
    // An account answers for every partner it bought through.
    const deals = v.accountId ? (await this.db.run({ as: 'customer', ...v }, (tx) => tx.rows(`SELECT id FROM customer_api.deals`))).map((d) => d.id) : []
    await this.db.system(async (tx) => {
      const pairs: Relation[] = v.customerId && v.partnerId ? [{ customerId: v.customerId, partnerId: v.partnerId }]
        : (await tx.rows(`SELECT DISTINCT customer_id, partner_org_id FROM core.opportunities WHERE id = ANY ($1)`, [deals])).map((d) => ({ customerId: d.customer_id, partnerId: d.partner_org_id }))
      for (const p of pairs) {
        for (const channel of CHANNELS) if (choices[channel] !== undefined) await tx.rows(`INSERT INTO core.consents (customer_id, partner_org_id, channel, allowed, given_by, at) VALUES ($1, $2, $3, $4, 'customer', $5)`, [p.customerId, p.partnerId, channel, choices[channel], this.clock.now()])
        await recordEvent(tx, 'customer', { type: 'customer.consent_changed', subject: ['customer', p.customerId], partnerOrgId: p.partnerId, summary: 'Customer changed how they may be contacted', details: choices })
      }
    })
  }
}
