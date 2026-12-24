import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { Injectable, UnauthorizedException } from '@nestjs/common'

/** A payment as confirmed by the provider, in the provider's own words. */
export interface ConfirmedPayment { providerRef: string; invoiceId: string; amountMinor: bigint; currency: string; feeMinor: bigint }

/** What every gateway must offer. A local BDT gateway and an international one plug in here. */
export interface PaymentProvider {
  readonly name: string
  /** Verifies the notification came from the provider and reads it. Throws if the signature is wrong. */
  readWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): ConfirmedPayment
}

/** Moves no real money. Signs its own notifications so the full webhook path is exercised. */
@Injectable()
export class TestProvider implements PaymentProvider {
  readonly name = 'test'
  readonly enabled = process.env.NODE_ENV !== 'production' || process.env.ALLOW_TEST_PAYMENTS === 'yes'
  private secret = process.env.TEST_PAYMENT_SECRET ?? randomBytes(32).toString('hex')

  sign(body: Buffer | string): string { return createHmac('sha256', this.secret).update(body).digest('hex') }

  charge(invoiceId: string, amountMinor: bigint, currency: string): { body: Buffer; signature: string } {
    const body = Buffer.from(JSON.stringify({ id: `test_${randomBytes(12).toString('hex')}`, invoiceId, currency, amountMinor: amountMinor.toString(), feeMinor: ((amountMinor * 290n + 5_000n) / 10_000n).toString() }))
    return { body, signature: this.sign(body) }
  }

  readWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): ConfirmedPayment {
    const given = Buffer.from(String(headers['x-signature'] ?? ''), 'hex')
    const expected = Buffer.from(this.sign(rawBody), 'hex')
    if (!this.enabled || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new UnauthorizedException('Invalid signature')
    const p = JSON.parse(rawBody.toString())
    return { providerRef: String(p.id), invoiceId: String(p.invoiceId), currency: String(p.currency), amountMinor: BigInt(p.amountMinor), feeMinor: BigInt(p.feeMinor) }
  }
}
