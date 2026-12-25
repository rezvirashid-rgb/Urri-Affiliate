import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Harness } from './harness.ts'

/** A stand-in for the three gateways. `paid` is what each one will say about a session. */
const paid = new Map<string, { amount: string; currency: string }>(), sessions = new Map<string, string>(), seen: string[] = []
let refuseRefunds = false, n = 0
const stub = createServer((req, res) => {
  let raw = ''
  req.on('data', (d) => (raw += d))
  req.on('end', () => {
    const url = new URL(req.url!, 'http://x'), q = url.searchParams, form = new URLSearchParams(raw), json = raw.startsWith('{') ? JSON.parse(raw) : {}
    const send = (b: unknown) => res.end(JSON.stringify(b))
    seen.push(url.pathname)
    const attemptOf = (v: string) => paid.get(v)
    // SSLCOMMERZ
    if (url.pathname === '/gwprocess/v4/api.php') { sessions.set('ssl', form.get('tran_id')!); return send({ status: 'SUCCESS', GatewayPageURL: 'https://pay.example/ssl', sessionkey: 'S1' }) }
    if (url.pathname === '/validator/api/validationserverAPI.php') { const t = q.get('val_id')!, p = attemptOf(t); return send(p ? { status: 'VALID', tran_id: t, bank_tran_id: `BANK-${t}`, amount: '1000.00', store_amount: '975.00', currency_type: p.currency, currency_amount: p.amount } : { status: 'INVALID_TRANSACTION' }) }
    if (url.pathname === '/validator/api/merchantTransIDvalidationAPI.php') {
      if (q.get('refund_amount')) return send(refuseRefunds ? { APIConnect: 'DONE', status: 'failed', errorReason: 'no balance' } : { APIConnect: 'DONE', status: 'success', refund_ref_id: 'R1' })
      const t = q.get('tran_id')!, p = attemptOf(t)
      return send({ APIConnect: 'DONE', element: p ? [{ status: 'VALIDATED', tran_id: t, bank_tran_id: `BANK-${t}`, amount: p.amount, currency_type: p.currency, currency_amount: p.amount }] : [] })
    }
    // bKash
    if (url.pathname === '/token/grant') return send(req.headers.username === 'u' ? { id_token: 'T' } : {})
    if (url.pathname === '/create') { const id = `PID${++n}`; sessions.set('bkash', id); return send({ paymentID: id, bkashURL: 'https://pay.example/bkash' }) }
    if (url.pathname === '/execute' || url.pathname === '/payment/status') { const p = paid.get(json.paymentID); return send(p ? { transactionStatus: 'Completed', trxID: `TRX-${json.paymentID}`, amount: p.amount } : { transactionStatus: 'Initiated' }) }
    if (url.pathname === '/payment/refund') return send({ transactionStatus: 'Completed', refundTrxID: 'RF1' })
    // Stripe
    if (url.pathname === '/v1/checkout/sessions') { const id = `cs_${++n}`; sessions.set('stripe', id); sessions.set(id, form.get('client_reference_id')!); return send({ id, url: 'https://pay.example/stripe' }) }
    if (url.pathname.startsWith('/v1/checkout/sessions/')) { const id = url.pathname.split('/').pop()!, p = paid.get(id); return send({ payment_status: p ? 'paid' : 'unpaid', client_reference_id: sessions.get(id), currency: p?.currency.toLowerCase(), amount_total: Number(p?.amount), payment_intent: { id: `pi_${id}`, latest_charge: { balance_transaction: { currency: p?.currency.toLowerCase(), fee: 320 } } } }) }
    if (url.pathname === '/v1/refunds') return send({ id: 're_1', status: 'succeeded' })
    res.writeHead(404).end()
  })
})

describe('payment gateways', () => {
  const h = new Harness()
  const keys = ['SSLCOMMERZ_STORE_ID', 'SSLCOMMERZ_STORE_PASSWORD', 'SSLCOMMERZ_URL', 'BKASH_APP_KEY', 'BKASH_APP_SECRET', 'BKASH_USERNAME', 'BKASH_PASSWORD', 'BKASH_URL', 'STRIPE_SECRET_KEY', 'STRIPE_URL']
  let product: any, partner: any
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params)) as Promise<any[]>
  const invoiceFor = async () => {
    const { orderId, customerToken } = await h.win(await h.deal(partner, product.id))
    const [invoice] = await sql(`SELECT * FROM core.invoices WHERE order_id = $1`, [orderId])
    return { invoice, token: customerToken }
  }
  const pay = (i: any, way: string) => h.call('POST', `/pay/${i.token}/invoices/${i.invoice.id}`, { way })
  const answer = (attempt: string, body: Record<string, string> = {}) => h.call('POST', `/payments/${attempt}`, body)
  const last = async () => (await sql(`SELECT id FROM core.payment_attempts ORDER BY created_at DESC, ctid DESC LIMIT 1`))[0].id as string
  const payments = (invoiceId: string) => sql(`SELECT * FROM core.payments WHERE invoice_id = $1`, [invoiceId])

  beforeAll(async () => {
    await new Promise<void>((done) => stub.listen(0, done))
    await h.start('partner_platform_test_gateways')
    const url = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`
    for (const k of keys) process.env[k] = k.endsWith('_URL') ? url : k === 'BKASH_USERNAME' ? 'u' : 'x'
    product = await h.product()
    partner = await h.partnerFor(product.id)
  })
  afterAll(async () => { for (const k of keys) delete process.env[k]; stub.close(); await h.stop() })

  it('counts an SSLCOMMERZ payment only after the gateway confirms it, once, and sends a refund back', async () => {
    const i = await invoiceFor()
    const opened = await pay(i, 'sslcommerz')
    expect(opened.body.url).toBe('https://pay.example/ssl')
    const attempt = await last()
    expect((await answer(attempt, { val_id: attempt, status: 'VALID' })).body.result).toBe('not_paid')
    expect(await payments(i.invoice.id)).toHaveLength(0)
    const total = (Number(i.invoice.total_minor) / 100).toFixed(2)
    paid.set(attempt, { amount: total, currency: i.invoice.currency })
    expect((await answer(attempt, { val_id: attempt })).body.result).toBe('applied')
    expect((await answer(attempt, { val_id: attempt })).body.result).toBe('already_recorded')
    const [row] = await payments(i.invoice.id)
    expect(row).toMatchObject({ provider: 'sslcommerz', amount_minor: i.invoice.total_minor })
    expect(Number(row.fee_minor)).toBe(Math.round(Number(i.invoice.total_minor) * 0.025))
    await h.admin.ok('POST', `/desk/invoices/${i.invoice.id}/refund`, { amount: '1.00', reason: 'Test' })
    expect((await sql(`SELECT state, ref FROM core.gateway_refunds`))[0]).toEqual({ state: 'sent', ref: 'R1' })
    refuseRefunds = true
    await h.admin.ok('POST', `/desk/invoices/${i.invoice.id}/refund`, { amount: '1.00', reason: 'Test again' })
    refuseRefunds = false
    expect((await sql(`SELECT title FROM core.tasks WHERE dedupe_key LIKE 'refund-send:%'`))[0].title).toMatch(/did not send back/)
  })

  it('takes bKash for taka only', async () => {
    const i = await invoiceFor()
    if (i.invoice.currency !== 'BDT') expect((await pay(i, 'bkash')).body.message).toMatch(/not available/)
  })

  it('takes a Stripe payment, and picks up one whose customer never came back', async () => {
    const i = await invoiceFor()
    await pay(i, 'stripe')
    const session = sessions.get('stripe')!
    paid.set(session, { amount: String(i.invoice.total_minor), currency: i.invoice.currency })
    await h.sweep()
    const [row] = await payments(i.invoice.id)
    expect(row).toMatchObject({ provider: 'stripe', provider_ref: `pi_${session}`, fee_minor: 320n })
  })
})
