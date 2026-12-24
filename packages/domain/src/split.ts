import { percentOf, type Minor } from './money.ts'

/** How one customer payment divides. The parts always sum to `totalMinor`. */
export interface PaymentSplit {
  totalMinor: Minor
  taxMinor: Minor
  supplierMinor: Minor
  /** One entry per partner line, in the caller's order. */
  partnerMinor: Minor[]
  /** Whatever remains. Can be negative when a below-guard price was approved. */
  marginMinor: Minor
}

export function invoiceTotals(baseMinor: Minor, taxBps: number): { taxMinor: Minor; totalMinor: Minor } {
  const taxMinor = percentOf(baseMinor, taxBps)
  return { taxMinor, totalMinor: baseMinor + taxMinor }
}

export function splitPayment(input: { baseMinor: Minor; taxMinor: Minor; supplierMinor: Minor; partnerMinor: Minor[] }): PaymentSplit {
  const partners = input.partnerMinor.reduce((a, b) => a + b, 0n)
  return {
    totalMinor: input.baseMinor + input.taxMinor,
    taxMinor: input.taxMinor,
    supplierMinor: input.supplierMinor,
    partnerMinor: [...input.partnerMinor],
    marginMinor: input.baseMinor - input.supplierMinor - partners,
  }
}

/**
 * The part of each share to take back for a refund. Works from cumulative totals, so any
 * series of partial refunds that reaches the full amount reverses every share exactly.
 */
export function splitRefund(original: PaymentSplit, refundedBeforeMinor: Minor, refundMinor: Minor): PaymentSplit {
  const after = refundedBeforeMinor + refundMinor
  if (refundMinor <= 0n) throw new Error('Refund must be above zero')
  if (after > original.totalMinor) throw new Error('Refund is more than was paid')
  const at = (part: Minor, cumulative: Minor) => (part * cumulative) / original.totalMinor
  const delta = (part: Minor) => at(part, after) - at(part, refundedBeforeMinor)
  const taxMinor = delta(original.taxMinor)
  const supplierMinor = delta(original.supplierMinor)
  const partnerMinor = original.partnerMinor.map(delta)
  return {
    totalMinor: refundMinor,
    taxMinor,
    supplierMinor,
    partnerMinor,
    marginMinor: refundMinor - taxMinor - supplierMinor - partnerMinor.reduce((a, b) => a + b, 0n),
  }
}
