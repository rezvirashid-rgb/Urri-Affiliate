import { Controller, Get, HttpCode, Inject, Param, Post, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import { Upload } from '../account/account.controller.ts'
import { csvRows, statementLines } from '../billing/bank.ts'
import { PaymentsService } from '../billing/payments.service.ts'
import { PayoutsService } from '../billing/payouts.service.ts'
import { decimal, toCells, toCsv } from '../insights/insights.service.ts'
import { toPdf } from '../insights/pdf.ts'
import { fromXlsx } from '../insights/xlsx.ts'
import { type Actor, Clock, Db, must, recordEvent, RuleError, setting } from '../shared/core.ts'
import { Audience, Can, currency, Id, Input, Me, Query, Roles } from '../shared/http.ts'
import { unseal } from '../shared/secrets.ts'

const xml = (v: unknown) => String(v ?? '').replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`)

export const Year = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional(), format: z.enum(['pdf', 'csv']).default('pdf') })

/** What a bank line most likely pays: the invoice or payout it names, for the same amount. */
const SUGGEST = `SELECT b.*, coalesce(i.ref, p.ref) AS suggestion, i.id AS invoice_id, p.id AS payout_id, coalesce(c.name, o.name) AS party FROM core.bank_lines b
  LEFT JOIN LATERAL (SELECT i.id, i.ref, r.customer_id FROM core.invoices i JOIN core.orders r ON r.id = i.order_id WHERE b.amount_minor > 0 AND i.status = 'open' AND i.currency = b.currency AND i.total_minor = b.amount_minor AND strpos(upper(b.description), i.ref) > 0 LIMIT 1) i ON true
  LEFT JOIN core.customers c ON c.id = i.customer_id
  LEFT JOIN LATERAL (SELECT p.id, p.ref, p.org_id FROM core.payouts p WHERE b.amount_minor < 0 AND p.status = 'processing' AND p.currency = b.currency AND p.amount_minor - p.tax_minor = -b.amount_minor AND strpos(upper(b.description), p.ref) > 0 LIMIT 1) p ON true
  LEFT JOIN core.organizations o ON o.id = p.org_id`

@Audience('platform') @Controller('desk')
export class FinanceController {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock, @Inject(PaymentsService) private payments: PaymentsService, @Inject(PayoutsService) private payouts: PayoutsService) {}

  @Get('bank') @Roles('finance') async bank() {
    return { lines: await this.db.system((tx) => tx.rows(`${SUGGEST} WHERE b.status = 'open' ORDER BY b.line_date, b.imported_at LIMIT 300`)) }
  }
  @Post('bank') @Roles('finance') async load(@Me() me: Actor, @Input(Upload.extend({ currency })) u: z.infer<typeof Upload> & { currency: string }) {
    const bytes = Buffer.from(u.data, 'base64')
    const rows = csvRows((bytes.subarray(0, 2).toString() === 'PK' ? fromXlsx(bytes) : bytes.toString('utf8')).replace(/^\uFEFF/, ''))
    const lines = statementLines(rows, u.currency)
    let added = 0
    await this.db.system(async (tx) => { for (const l of lines) added += (await tx.rows(`INSERT INTO core.bank_lines (line_date, description, amount_minor, currency, fingerprint) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (fingerprint) DO NOTHING RETURNING id`, [l.date, l.description, l.amount, u.currency, l.fingerprint])).length })
    // A line that names its invoice or payout for the exact amount is booked at once. Anything refused stays for a person.
    let booked = 0
    const exact = await this.db.system((tx) => tx.rows(`SELECT id FROM (${SUGGEST} WHERE b.status = 'open') x WHERE suggestion IS NOT NULL ORDER BY line_date LIMIT 500`))
    for (const l of exact) await this.match(me, l.id).then(() => booked++, (e) => console.error(e))
    return { added, repeated: lines.length - added, booked }
  }
  /** Books the line through the same steps as entering it by hand, so the same rules apply. */
  @Post('bank/:id/match') @Roles('finance') @HttpCode(204) async match(@Me() me: Actor, @Id() id: string) {
    const l = await this.db.system(async (tx) => must(tx.row(`${SUGGEST} WHERE b.id = $1 AND b.status = 'open'`, [id]), 'Statement line'))
    const ref = `bank:${l.fingerprint.slice(0, 16)}`
    if (l.invoice_id) await this.payments.receive({ provider: 'bank_transfer', providerRef: ref, invoiceId: l.invoice_id, amountMinor: l.amount_minor, feeMinor: 0n, currency: l.currency }, me)
    else if (l.payout_id) await this.payouts.settle(me, l.payout_id, { status: 'paid', bankReference: ref })
    else throw new RuleError('Nothing matches this line. Record it from the invoice or payout itself.')
    await this.db.system((tx) => tx.rows(`UPDATE core.bank_lines SET status = 'matched', matched = $2 WHERE id = $1`, [id, l.suggestion]))
  }
  @Post('bank/:id/ignore') @Roles('finance') @HttpCode(204) async ignore(@Id() id: string) { await this.db.system((tx) => must(tx.row(`UPDATE core.bank_lines SET status = 'ignored' WHERE id = $1 AND status = 'open' RETURNING id`, [id]), 'Statement line')) }

  /** The payouts being paid, ready to upload to the bank or wallet. Shows full account numbers, and records that. */
  @Get('payout-file/:format') @Roles('finance') async file(@Me() me: Actor, @Param('format') format: string, @Res() res: Response) {
    if (!['bank', 'wallet', 'iso'].includes(format)) throw new RuleError('Choose bank, wallet or iso')
    const rows = await this.db.system(async (tx) => {
      const found = await tx.rows(`SELECT p.ref, p.currency, p.amount_minor - p.tax_minor AS amount, a.holder, a.institution, a.method, a.details_encrypted, a.org_id, e.name AS payer FROM core.payouts p JOIN core.payout_accounts a ON a.id = p.account_id JOIN core.legal_entities e ON e.id = p.entity_id
        WHERE p.status = 'processing' AND a.method = ANY ($1) ORDER BY p.ref`, [format === 'wallet' ? ['mobile_wallet'] : ['bank']])
      for (const org of new Set(found.map((r) => r.org_id))) await recordEvent(tx, me, { type: 'payout_account.viewed', subject: ['organization', org], summary: 'Payout account details put in a payment file' })
      return found.map((r): Record<string, any> => ({ ...r, ...(unseal(r.details_encrypted, r.org_id) as { accountNumber: string; routing: string | null }) }))
    })
    const send = (type: string, name: string, body: string) => res.set({ 'content-type': type, 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' }).send(body)
    if (format !== 'iso') {
      return send('text/csv; charset=utf-8', `payouts-${format}.csv`, toCsv(rows.map((r) => (format === 'bank'
        ? { account_name: r.holder, account_number: r.accountNumber, bank_and_branch: r.institution, routing_number: r.routing ?? '', currency: r.currency, amount: decimal(r.amount, r.currency), reference: r.ref }
        : { wallet_number: r.accountNumber, wallet: r.institution, name: r.holder, amount: decimal(r.amount, r.currency), reference: r.ref }))))
    }
    const now = this.clock.now(), groups = [...Map.groupBy(rows, (r) => `${r.payer}|${r.currency}`).values()]
    const total = (l: typeof rows) => l.reduce((n, r) => n + Number(decimal(r.amount, r.currency)), 0).toFixed(2)
    send('application/xml', 'payouts-iso20022.xml', `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03"><CstmrCdtTrfInitn><GrpHdr><MsgId>PAY-${now.getTime()}</MsgId><CreDtTm>${now.toISOString().slice(0, 19)}</CreDtTm><NbOfTxs>${rows.length}</NbOfTxs><InitgPty><Nm>${xml(rows[0]?.payer)}</Nm></InitgPty></GrpHdr>${groups.map((g, i) =>
      `<PmtInf><PmtInfId>${i + 1}</PmtInfId><PmtMtd>TRF</PmtMtd><NbOfTxs>${g.length}</NbOfTxs><CtrlSum>${total(g)}</CtrlSum><ReqdExctnDt>${now.toISOString().slice(0, 10)}</ReqdExctnDt><Dbtr><Nm>${xml(g[0]!.payer)}</Nm></Dbtr><DbtrAcct><Id><Othr><Id>${xml(process.env.PAYER_ACCOUNT || 'NOTPROVIDED')}</Id></Othr></Id></DbtrAcct><DbtrAgt><FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId></DbtrAgt>${g.map((r) =>
        `<CdtTrfTxInf><PmtId><EndToEndId>${r.ref}</EndToEndId></PmtId><Amt><InstdAmt Ccy="${r.currency}">${decimal(r.amount, r.currency)}</InstdAmt></Amt><CdtrAgt><FinInstnId><Nm>${xml(r.institution)}</Nm>${r.routing ? `<Othr><Id>${xml(r.routing)}</Id></Othr>` : ''}</FinInstnId></CdtrAgt><Cdtr><Nm>${xml(r.holder)}</Nm></Cdtr><CdtrAcct><Id><Othr><Id>${xml(r.accountNumber)}</Id></Othr></Id></CdtrAcct><RmtInf><Ustrd>${r.ref}</Ustrd></RmtInf></CdtTrfTxInf>`).join('')}</PmtInf>`).join('')}</CstmrCdtTrfInitn></Document>`)
  }

  @Get('organizations/:id/tax-certificate') @Roles('finance') async certificate(@Id() id: string, @Query(Year) q: z.infer<typeof Year>, @Res() res: Response) { await certificate(this.db, id, q, res, this.clock.now()) }
}

/** Tax kept back from one organization's payouts in one tax year, with the payouts it came from. */
async function certificate(db: Db, orgId: string, q: z.infer<typeof Year>, res: Response, now: Date): Promise<void> {
  const { rows, name, from, to } = await db.system(async (tx) => {
    const month = await setting(tx, 'tax_year_start_month')
    const year = q.year ?? now.getUTCFullYear() - (now.getUTCMonth() + 1 < month ? 1 : 0)
    const from = new Date(Date.UTC(year, month - 1, 1)), to = new Date(Date.UTC(year + 1, month - 1, 1))
    const { name } = await must(tx.row(`SELECT name FROM core.organizations WHERE id = $1`, [orgId]), 'Organization')
    const rows = await tx.rows(`SELECT p.paid_at AS date, p.ref AS payout, e.name AS paid_by, p.currency, p.amount_minor AS amount, p.tax_minor AS tax_kept_back, p.amount_minor - p.tax_minor AS sent, p.bank_reference FROM core.payouts p JOIN core.legal_entities e ON e.id = p.entity_id
      WHERE p.org_id = $1 AND p.status = 'paid' AND p.paid_at >= $2 AND p.paid_at < $3 AND p.tax_minor > 0 ORDER BY p.paid_at`, [orgId, from, to])
    return { rows, name, from, to }
  })
  const totals = [...Map.groupBy(rows, (r) => r.currency as string)].map(([c, l]) => ({ date: '', payout: 'Total', paid_by: '', currency: c, amount: l.reduce((n, r) => n + r.amount, 0n), tax_kept_back: l.reduce((n, r) => n + r.tax_kept_back, 0n), sent: l.reduce((n, r) => n + r.sent, 0n), bank_reference: '' }))
  const all = [...rows, ...totals]
  const send = (type: string, ext: string, body: string | Buffer) => res.set({ 'content-type': type, 'content-disposition': `attachment; filename="tax-withheld-${from.getUTCFullYear()}.${ext}"` }).send(body)
  if (q.format === 'csv') return void send('text/csv; charset=utf-8', 'csv', `\uFEFF${toCsv(all)}`)
  send('application/pdf', 'pdf', await toPdf(toCells(all), `Tax withheld from ${name}, ${from.toISOString().slice(0, 10)} to ${new Date(to.getTime() - 86_400_000).toISOString().slice(0, 10)}. Prepared from platform records.`))
}

@Audience('partner') @Controller('account')
export class TaxController {
  constructor(@Inject(Db) private db: Db, @Inject(Clock) private clock: Clock) {}
  @Get('tax-certificate') @Can('money') async mine(@Me() me: Actor, @Query(Year) q: z.infer<typeof Year>, @Res() res: Response) { await certificate(this.db, me.orgId, q, res, this.clock.now()) }
}
