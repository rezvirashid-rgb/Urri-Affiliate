import { createHash } from 'node:crypto'
import { parseMoney } from '@app/domain'
import { RuleError } from '../shared/core.ts'

/** Rows of a comma-separated file, with quoted values. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
    else if (c === '"') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else if (c !== '\r') cell += c
  }
  if (cell || row.length) rows.push([...row, cell])
  return rows.filter((r) => r.some((v) => v.trim()))
}

export interface BankLine { date: string; description: string; amount: bigint; fingerprint: string }
/** Reads a statement with a date, a description, and either one signed amount or separate credit and debit columns. */
export function statementLines(rows: string[][], currency: string): BankLine[] {
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase())
  const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h.includes(n)))
  const date = col('date'), about = col('description', 'narration', 'particulars', 'detail'), amount = col('amount'), credit = col('credit', 'deposit'), debit = col('debit', 'withdrawal')
  if (date < 0 || about < 0 || (amount < 0 && (credit < 0 || debit < 0))) throw new RuleError('The first row must name the columns: Date, Description, and Amount (or Credit and Debit)')
  const seen = new Map<string, number>()
  return rows.slice(1).flatMap((r, i) => {
    const value = (at: number) => { const v = (r[at] ?? '').replace(/[,\s]/g, ''); if (!v || Number(v) === 0) return 0n; try { const n = parseMoney(v.replace(/^[-+]/, ''), currency); return v.startsWith('-') ? -n : n } catch { throw new RuleError(`Row ${i + 2}: "${r[at]}" is not an amount`) } }
    const total = amount >= 0 ? value(amount) : value(credit) - value(debit)
    if (total === 0n) return []
    const raw = (r[date] ?? '').trim(), local = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(raw)
    // Day first, as banks here write it.
    const iso = local ? `${local[3]}-${local[2]!.padStart(2, '0')}-${local[1]!.padStart(2, '0')}` : raw.slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(Date.parse(iso))) throw new RuleError(`Row ${i + 2}: "${raw}" is not a date`)
    const description = (r[about] ?? '').trim().slice(0, 500), key = `${iso}|${description}|${total}|${currency}`
    // Two identical lines in one statement are two payments; the same statement sent again adds nothing.
    const nth = (seen.get(key) ?? 0) + 1
    seen.set(key, nth)
    return [{ date: iso, description, amount: total, fingerprint: createHash('sha256').update(`${key}|${nth}`).digest('hex') }]
  })
}
