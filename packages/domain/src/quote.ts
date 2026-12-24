import { percentOf, type Minor } from './money.ts'
import type { SupplyTerms } from './pricing.ts'

export interface Line {
  name: string
  quantity: number
  unitPriceMinor: Minor
  /** What the company is owed per unit under a net price. null when it earns a share of the price instead. */
  unitNetMinor: Minor | null
  /** false for one-time work such as setup or training: billed on the first invoice only. */
  recurring: boolean
}
export interface VolumeBreak { fromQuantity: number; discountBps: number }

/** Totals for one invoice. The first invoice carries every line, later ones only the recurring lines. */
export function priceLines(input: { lines: Line[]; discountBps: number; terms: SupplyTerms; first: boolean }): { subtotalMinor: Minor; discountMinor: Minor; baseMinor: Minor; supplierMinor: Minor } {
  const lines = input.first ? input.lines : input.lines.filter((l) => l.recurring)
  const subtotalMinor = lines.reduce((sum, l) => sum + l.unitPriceMinor * BigInt(l.quantity), 0n)
  const discountMinor = percentOf(subtotalMinor, input.discountBps)
  const baseMinor = subtotalMinor - discountMinor
  if (input.terms.model === 'share') return { subtotalMinor, discountMinor, baseMinor, supplierMinor: baseMinor - percentOf(baseMinor, input.terms.totalCommissionBps) }
  // A discount never lowers a net price: the company still receives what it asked for.
  const supplierMinor = lines.reduce((sum, l) => {
    if (l.unitNetMinor === null) throw new Error(`"${l.name}" has no net price`)
    return sum + l.unitNetMinor * BigInt(l.quantity)
  }, 0n)
  return { subtotalMinor, discountMinor, baseMinor, supplierMinor }
}

export function volumeDiscount(breaks: VolumeBreak[], quantity: number): number {
  return breaks.reduce((best, b) => (quantity >= b.fromQuantity && b.discountBps > best ? b.discountBps : best), 0)
}
export function validateBreaks(breaks: VolumeBreak[]): string[] {
  const errors: string[] = []
  breaks.forEach((b, i) => {
    if (!Number.isInteger(b.fromQuantity) || b.fromQuantity < 2) errors.push('A volume discount starts at 2 or more')
    if (!Number.isInteger(b.discountBps) || b.discountBps <= 0 || b.discountBps >= 10_000) errors.push('A volume discount must be between 0% and 100%')
    if (i > 0 && (b.fromQuantity <= breaks[i - 1]!.fromQuantity || b.discountBps <= breaks[i - 1]!.discountBps)) errors.push('Volume discounts must rise with quantity')
  })
  return [...new Set(errors)]
}
