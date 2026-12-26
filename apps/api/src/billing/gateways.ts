/**
 * The real payment gateways. Each one opens a payment page, then answers, server to server, whether
 * the money arrived. Nothing a browser or a callback says is believed without that answer.
 */
import { formatMoney, parseMoney } from '@app/domain'

const env = (k: string) => process.env[k] ?? ''

export interface Start { attempt: string; amountMinor: bigint; currency: string; title: string; returnUrl: string; customer: { name: string; email: string; phone?: string | null; country?: string | null } }
export interface Paid { providerRef: string; amountMinor: bigint; currency: string; feeMinor: bigint }
export interface Refunded { state: 'sent' | 'processing'; ref: string }

export interface Gateway {
  name: string
  label: string
  keys: string[]
  takes: (currency: string) => boolean
  /** Returns the page to send the customer to, and the gateway's own name for this session. */
  start: (s: Start) => Promise<{ url: string; session: string }>
  /** `seen` is what came back with the customer. Returns nothing while the money has not arrived. */
  check: (a: { attempt: string; session: string; seen: Record<string, string> }) => Promise<Paid | undefined>
  refund: (r: { providerRef: string; refundId: string; amountMinor: bigint; currency: string; reason: string }) => Promise<Refunded>
}

async function json(url: string, init: RequestInit = {}): Promise<any> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) })
  const body: any = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`The payment gateway answered ${r.status}: ${String(body.error?.message ?? body.errorMessage ?? '').slice(0, 200)}`)
  return body
}
const decimal = (minor: bigint, currency: string) => formatMoney(minor, currency).replace(/[^\d.]/g, '')

// SSLCOMMERZ: hosted page, then its order validation API.
const sslBase = () => env('SSLCOMMERZ_URL') || (env('SSLCOMMERZ_LIVE') === 'yes' ? 'https://securepay.sslcommerz.com' : 'https://sandbox.sslcommerz.com')
const sslStore = () => ({ store_id: env('SSLCOMMERZ_STORE_ID'), store_passwd: env('SSLCOMMERZ_STORE_PASSWORD') })
const sslcommerz: Gateway = {
  name: 'sslcommerz', label: 'Card, mobile wallet or bank (SSLCOMMERZ)', keys: ['SSLCOMMERZ_STORE_ID', 'SSLCOMMERZ_STORE_PASSWORD'],
  takes: () => true,
  async start(s) {
    const b = await json(`${sslBase()}/gwprocess/v4/api.php`, { method: 'POST', body: new URLSearchParams({
      ...sslStore(), total_amount: decimal(s.amountMinor, s.currency), currency: s.currency, tran_id: s.attempt,
      success_url: s.returnUrl, fail_url: s.returnUrl, cancel_url: s.returnUrl, ipn_url: s.returnUrl,
      cus_name: s.customer.name, cus_email: s.customer.email, cus_add1: 'Not given', cus_city: 'Not given', cus_country: s.customer.country || 'Bangladesh', cus_phone: s.customer.phone || '0000000000',
      shipping_method: 'NO', product_name: s.title.slice(0, 100), product_category: 'software', product_profile: 'non-physical-goods',
    }) })
    if (b.status !== 'SUCCESS' || !b.GatewayPageURL) throw new Error(`SSLCOMMERZ did not open a payment: ${String(b.failedreason ?? b.status)}`)
    return { url: String(b.GatewayPageURL), session: String(b.sessionkey ?? '') }
  },
  async check({ attempt, seen }) {
    const q = (extra: Record<string, string>) => new URLSearchParams({ ...extra, ...sslStore(), format: 'json' })
    const found = seen.val_id
      ? [await json(`${sslBase()}/validator/api/validationserverAPI.php?${q({ val_id: seen.val_id })}`)]
      : ((await json(`${sslBase()}/validator/api/merchantTransIDvalidationAPI.php?${q({ tran_id: attempt })}`)).element ?? [])
    const p = found.find((x: any) => ['VALID', 'VALIDATED'].includes(x.status) && x.tran_id === attempt)
    if (!p?.bank_tran_id) return undefined
    // The amount is given in taka, and in the invoice's own currency beside it.
    const currency = String(p.currency_type || p.currency), amountMinor = parseMoney(String(p.currency_amount || p.amount), currency)
    const fee = Number(p.amount) > 0 && p.store_amount ? Math.max(0, 1 - Number(p.store_amount) / Number(p.amount)) : 0
    return { providerRef: String(p.bank_tran_id), currency, amountMinor, feeMinor: BigInt(Math.round(Number(amountMinor) * fee)) }
  },
  async refund(r) {
    const b = await json(`${sslBase()}/validator/api/merchantTransIDvalidationAPI.php?${new URLSearchParams({ bank_tran_id: r.providerRef, refe_id: r.refundId, refund_amount: decimal(r.amountMinor, r.currency), refund_remarks: r.reason.slice(0, 250), ...sslStore(), format: 'json' })}`)
    if (b.APIConnect !== 'DONE' || !['success', 'processing'].includes(b.status)) throw new Error(`SSLCOMMERZ refused the refund: ${String(b.errorReason ?? b.status ?? b.APIConnect)}`)
    return { state: b.status === 'success' ? 'sent' : 'processing', ref: String(b.refund_ref_id ?? '') }
  },
}

// bKash tokenized checkout. Taka only.
const bkashBase = () => env('BKASH_URL') || `https://tokenized.${env('BKASH_LIVE') === 'yes' ? 'pay' : 'sandbox'}.bka.sh/v1.2.0-beta/tokenized/checkout`
async function bkash(path: string, body: Record<string, string>): Promise<any> {
  const post = (url: string, headers: Record<string, string>, data: unknown) => json(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', ...headers }, body: JSON.stringify(data) })
  const grant = await post(`${bkashBase()}/token/grant`, { username: env('BKASH_USERNAME'), password: env('BKASH_PASSWORD') }, { app_key: env('BKASH_APP_KEY'), app_secret: env('BKASH_APP_SECRET') })
  if (!grant.id_token) throw new Error('bKash did not accept the sign-in')
  return post(`${bkashBase()}${path}`, { authorization: String(grant.id_token), 'x-app-key': env('BKASH_APP_KEY') }, body)
}
const bkashGateway: Gateway = {
  name: 'bkash', label: 'bKash', keys: ['BKASH_APP_KEY', 'BKASH_APP_SECRET', 'BKASH_USERNAME', 'BKASH_PASSWORD'],
  takes: (c) => c === 'BDT',
  async start(s) {
    const b = await bkash('/create', { mode: '0011', payerReference: s.attempt, callbackURL: s.returnUrl, amount: decimal(s.amountMinor, s.currency), currency: 'BDT', intent: 'sale', merchantInvoiceNumber: s.attempt })
    if (!b.paymentID || !b.bkashURL) throw new Error(`bKash did not open a payment: ${String(b.statusMessage ?? '')}`)
    return { url: String(b.bkashURL), session: String(b.paymentID) }
  },
  async check({ session, seen }) {
    let b = seen.status === 'success' ? await bkash('/execute', { paymentID: session }) : {}
    if (b.transactionStatus !== 'Completed') b = await bkash('/payment/status', { paymentID: session })
    if (b.transactionStatus !== 'Completed' || !b.trxID) return undefined
    return { providerRef: `${session}:${b.trxID}`, currency: 'BDT', amountMinor: parseMoney(String(b.amount), 'BDT'), feeMinor: 0n }
  },
  async refund(r) {
    const [paymentID, trxID] = r.providerRef.split(':')
    const b = await bkash('/payment/refund', { paymentID: paymentID!, trxID: trxID!, amount: decimal(r.amountMinor, r.currency), sku: r.refundId.slice(0, 30), reason: r.reason.slice(0, 250) })
    if (b.transactionStatus !== 'Completed') throw new Error(`bKash refused the refund: ${String(b.statusMessage ?? b.errorMessage ?? '')}`)
    return { state: 'sent', ref: String(b.refundTrxID ?? '') }
  },
}

// Stripe Checkout.
const stripeCall = (path: string, form?: Record<string, string>, key?: string) => json(`${env('STRIPE_URL') || 'https://api.stripe.com'}/v1${path}`, {
  method: form ? 'POST' : 'GET', headers: { authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`, ...(key && { 'idempotency-key': key }) }, ...(form && { body: new URLSearchParams(form) }),
})
const stripe: Gateway = {
  name: 'stripe', label: 'Card (Stripe)', keys: ['STRIPE_SECRET_KEY'],
  takes: () => true,
  async start(s) {
    const b = await stripeCall('/checkout/sessions', { mode: 'payment', success_url: s.returnUrl, cancel_url: s.returnUrl, client_reference_id: s.attempt, customer_email: s.customer.email,
      'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': s.currency.toLowerCase(), 'line_items[0][price_data][unit_amount]': String(s.amountMinor), 'line_items[0][price_data][product_data][name]': s.title.slice(0, 200) }, s.attempt)
    if (!b.url || !b.id) throw new Error('Stripe did not open a payment')
    return { url: String(b.url), session: String(b.id) }
  },
  async check({ attempt, session }) {
    const b = await stripeCall(`/checkout/sessions/${encodeURIComponent(session)}?expand[]=payment_intent.latest_charge.balance_transaction`)
    if (b.payment_status !== 'paid' || b.client_reference_id !== attempt) return undefined
    const currency = String(b.currency).toUpperCase(), cost = b.payment_intent?.latest_charge?.balance_transaction
    return { providerRef: String(b.payment_intent?.id ?? b.payment_intent), currency, amountMinor: BigInt(b.amount_total), feeMinor: cost && String(cost.currency).toUpperCase() === currency ? BigInt(cost.fee) : 0n }
  },
  async refund(r) {
    const b = await stripeCall('/refunds', { payment_intent: r.providerRef, amount: String(r.amountMinor) }, r.refundId)
    if (!['succeeded', 'pending'].includes(b.status)) throw new Error(`Stripe refused the refund: ${String(b.failure_reason ?? b.status)}`)
    return { state: b.status === 'succeeded' ? 'sent' : 'processing', ref: String(b.id) }
  },
}

export const GATEWAYS: Gateway[] = [sslcommerz, bkashGateway, stripe]
export const gatewayReady = (g: Gateway) => g.keys.every((k) => env(k))
export const gateway = (name: string) => GATEWAYS.find((g) => g.name === name && gatewayReady(g))
export const waysToPay = (currency: string) => GATEWAYS.filter((g) => gatewayReady(g) && g.takes(currency)).map((g) => ({ id: g.name, label: g.label }))
