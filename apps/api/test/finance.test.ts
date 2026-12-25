import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { csvRows, statementLines } from '../src/billing/bank.ts'
import { Harness, type Json } from './harness.ts'

describe('finance files', () => {
  const h = new Harness()
  const sql = (text: string, params: unknown[] = []) => h.db.system((tx) => tx.rows(text, params)) as Promise<any[]>
  let product: any, partner: any
  const file = (path: string, token = h.admin.token) => h.call('GET', path, undefined, token)
  const upload = (text: string) => ({ label: 'statement', mime: 'text/csv', data: Buffer.from(text).toString('base64'), currency: 'USD' })

  beforeAll(async () => {
    await h.start('partner_platform_test_finance')
    product = await h.product()
    partner = await h.partnerFor(product.id)
  })
  afterAll(() => h.stop())

  it('reads statements with either kind of amount column', () => {
    const lines = statementLines(csvRows('Date,Narration,Debit,Credit\r\n05/01/2026,"Fee, bank",12.50,\r\n2026-01-06,IN,,100'), 'USD')
    expect(lines.map((l) => [l.date, l.amount])).toEqual([['2026-01-05', -1250n], ['2026-01-06', 10000n]])
    expect(() => statementLines(csvRows('a,b'), 'USD')).toThrow(/name the columns/)
  })

  it('matches a statement line to an invoice, once', async () => {
    await h.win(await h.deal(partner, product.id))
    const [inv] = await sql(`SELECT ref, total_minor::text AS total FROM core.invoices WHERE status = 'open'`)
    const amount = (Number(inv.total) / 100).toFixed(2), text = `Date,Description,Amount\n2026-01-05,TRF ${inv.ref},${amount}\n2026-01-05,Unknown,5`
    expect(await h.admin.ok('POST', '/desk/bank', upload(text))).toEqual({ added: 2, repeated: 0 })
    expect(await h.admin.ok('POST', '/desk/bank', upload(text))).toEqual({ added: 0, repeated: 2 })
    const { lines } = await h.admin.ok('GET', '/desk/bank')
    const match = lines.find((l: Json) => l.suggestion === inv.ref)
    await h.admin.ok('POST', `/desk/bank/${match.id}/match`)
    expect((await sql(`SELECT status FROM core.invoices WHERE ref = $1`, [inv.ref]))[0].status).toBe('paid')
    expect(await h.admin.no('POST', `/desk/bank/${lines.find((l: Json) => !l.suggestion).id}/match`)).toMatch(/Nothing matches/)
  })

  it('exports a journal whose sides are equal and agree with the books', async () => {
    const body = (await file('/insights/export/journal')).text.trim().split('\r\n')
    const head = body[0]!.split(','), at = (n: string) => head.indexOf(n)
    const sum = (n: string) => body.slice(1).reduce((t, r) => t + Math.round(Number(r.split(',')[at(n)]) * 100), 0)
    const [books] = await sql(`SELECT coalesce(sum(amount_minor) FILTER (WHERE amount_minor > 0), 0)::int AS debit FROM core.ledger_entries`)
    expect([sum('debit'), sum('credit')]).toEqual([books.debit, books.debit])
  })

  it('puts waiting payouts in a bank file and gives a tax certificate that matches', async () => {
    const [org] = await sql(`SELECT m.org_id AS id, m.user_id FROM core.memberships m WHERE m.org_id = $1 LIMIT 1`, [partner.id])
    const [entity] = await sql(`SELECT id FROM core.legal_entities LIMIT 1`)
    const [admin] = await sql(`SELECT user_id FROM core.memberships m JOIN core.organizations o ON o.id = m.org_id WHERE o.kind = 'platform' LIMIT 1`)
    await partner.ok('POST', '/account/payout-accounts', { method: 'bank', holder: 'Test & Sons', institution: 'City Bank, Gulshan', country: 'BD', accountNumber: '1234567890' })
    const [account] = await sql(`SELECT id FROM core.payout_accounts WHERE org_id = $1`, [org.id])
    const pay = (status: string) => sql(`INSERT INTO core.payouts (entity_id, org_id, currency, amount_minor, tax_minor, created_by, account_id, created_at, status, paid_at, bank_reference) VALUES ($1, $2, 'USD', 10000, 500, $3, $4, $5, $6, $7, $8)`, [entity.id, org.id, admin.user_id, account.id, h.now, status, status === 'paid' ? h.now : null, status === 'paid' ? 'T1' : null])
    await pay('processing'); await pay('paid')
    const bank = await file('/desk/payout-file/bank')
    expect(bank.text).toContain('1234567890')
    expect(bank.text).toContain('95.00')
    expect((await file('/desk/payout-file/iso')).text).toContain('Test &#38; Sons')
    expect((await file('/desk/payout-file/wallet')).text).toContain('Nothing to show')
    expect((await file('/desk/payout-file/bank', partner.token)).status).toBe(403)
    const certificate = await file('/account/tax-certificate?format=csv', partner.token)
    expect(certificate.text).toContain('"Total","","USD",100.00,5.00,95.00')
    expect((await file('/account/tax-certificate', partner.token)).text.startsWith('%PDF')).toBe(true)
  })
})
