import { randomBytes } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import type { Row } from '@app/db'
import { addDays, formatMoney } from '@app/domain'
import { appUrl, Clock, Db, must, openTask, RuleError } from '../shared/core.ts'
import { limit } from '../shared/limits.ts'
import { gateway } from './gateways.ts'
import { PaymentsService } from './payments.service.ts'

@Injectable()
export class CheckoutService {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(PaymentsService) private payments: PaymentsService) {}

  /** `invoice` must come from the customer's own view. */
  async start(invoice: Row, way: string, back: string): Promise<{ url: string }> {
    const g = gateway(way)
    if (!g || !g.takes(invoice.currency)) throw new RuleError('This way of paying is not available for this invoice')
    if (invoice.status !== 'open') throw new RuleError('This invoice does not need a payment')
    const to = await this.db.system(async (tx) => must(tx.row(`SELECT l.contact_name AS name, l.contact_email AS email, i.ref, o.ref AS order_ref FROM core.invoices i JOIN core.orders o ON o.id = i.order_id
      JOIN core.opportunities d ON d.id = o.opportunity_id JOIN core.leads l ON l.id = d.lead_id WHERE i.id = $1`, [invoice.id]), 'Invoice'))
    await limit(`pay:${invoice.id}`, 10, 10)
    const attempt = randomBytes(12).toString('hex')
    const opened = await g.start({ attempt, amountMinor: invoice.total_minor, currency: invoice.currency, title: `Invoice ${to.ref}`, returnUrl: appUrl(`/payments/${attempt}`), customer: { name: to.name, email: to.email } })
      .catch((e: Error) => { console.error(e); throw new RuleError('The payment page could not be opened. Try again, or pay by bank transfer.') })
    await this.db.system((tx) => tx.rows(`INSERT INTO core.payment_attempts (id, invoice_id, provider, session, back, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [attempt, invoice.id, g.name, opened.session, /^\/(?![/\\])/.test(back) ? back : '/', this.clock.now()]))
    return { url: opened.url }
  }

  /** Asks the gateway what happened. Safe to call any number of times, by anyone who knows the attempt. */
  async confirm(attempt: string, seen: Record<string, string> = {}): Promise<{ result: string; back: string }> {
    const a = await this.db.system(async (tx) => must(tx.row(`SELECT * FROM core.payment_attempts WHERE id = $1`, [attempt]), 'Payment'))
    const done = (result: string) => ({ result, back: a.back as string })
    if (a.paid_at) return done('already_recorded')
    const g = gateway(a.provider)
    if (!g) throw new RuleError('This way of paying is switched off')
    const paid = await g.check({ attempt, session: a.session, seen }).catch((e: Error) => { console.error(e); return undefined })
    if (!paid) return done('not_paid')
    // The gateway has the money. If it cannot be booked, a person must see it.
    const result = await this.payments.receive({ provider: g.name, invoiceId: a.invoice_id, ...paid }, 'customer').catch(async (e: Error) => {
      await this.db.system((tx) => openTask(tx, { key: `unbooked:${attempt}`, kind: 'customer_credit', title: `${g.name} took ${formatMoney(paid.amountMinor, paid.currency)} (reference ${paid.providerRef}) but it could not be booked: ${e.message}`.slice(0, 400), dueAt: addDays(this.clock.now(), 1) }))
      throw e
    })
    await this.db.system((tx) => tx.rows(`UPDATE core.payment_attempts SET paid_at = $2 WHERE id = $1`, [attempt, this.clock.now()]))
    return done(result)
  }

  /** For a customer who paid and closed the page before coming back. */
  async recheck(): Promise<void> {
    const open = await this.db.system((tx) => tx.rows(`SELECT id, provider FROM core.payment_attempts WHERE paid_at IS NULL AND created_at > $1 ORDER BY created_at DESC LIMIT 200`, [addDays(this.clock.now(), -2)]))
    for (const a of open) if (gateway(a.provider)) await this.confirm(a.id).catch((e) => console.error(e))
  }
}
