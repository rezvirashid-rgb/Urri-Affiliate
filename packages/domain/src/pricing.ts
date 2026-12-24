import { assertBps, percentOf, type Minor } from './money.ts'
import { worstCaseCommission, type CommissionPolicy } from './commission.ts'

/**
 * net:   the supplier is owed a fixed net price; the platform chose the selling price.
 * share: the supplier chose the selling price and gives up a percentage of it.
 */
export type SupplyTerms =
  | { model: 'net'; netPriceMinor: Minor }
  | { model: 'share'; totalCommissionBps: number }

/** What the supplier is owed for one invoice of `quantity` units with this net-of-tax base. */
export function supplierDue(terms: SupplyTerms, baseMinor: Minor, quantity: number): Minor {
  if (terms.model === 'net') return terms.netPriceMinor * BigInt(quantity)
  assertBps(terms.totalCommissionBps)
  return baseMinor - percentOf(baseMinor, terms.totalCommissionBps)
}

export interface GuardSettings {
  /** Share of the selling price that must remain after supplier, partner and gateway costs. */
  minMarginBps: number
  /** Allowance for payment gateway fees. */
  gatewayAllowanceBps: number
}

export interface GuardResult {
  ok: boolean
  priceMinor: Minor
  supplierMinor: Minor
  commissionMinor: Minor
  gatewayMinor: Minor
  marginMinor: Minor
  requiredMarginMinor: Minor
}

/** Checks the least favourable case, so a price that passes stays profitable under every trigger. */
export function checkMargin(priceMinor: Minor, terms: SupplyTerms, policy: CommissionPolicy, settings: GuardSettings): GuardResult {
  return checkInvoiceMargin(priceMinor, supplierDue(terms, priceMinor, 1), policy, settings)
}

/** The same check for a whole invoice, such as a quote with options and a discount. */
export function checkInvoiceMargin(priceMinor: Minor, supplierMinor: Minor, policy: CommissionPolicy, settings: GuardSettings): GuardResult {
  const commissionMinor = worstCaseCommission(policy, priceMinor)
  const gatewayMinor = percentOf(priceMinor, settings.gatewayAllowanceBps)
  const marginMinor = priceMinor - supplierMinor - commissionMinor - gatewayMinor
  const requiredMarginMinor = percentOf(priceMinor, settings.minMarginBps)
  return {
    ok: marginMinor >= requiredMarginMinor && marginMinor >= 0n,
    priceMinor, supplierMinor, commissionMinor, gatewayMinor, marginMinor, requiredMarginMinor,
  }
}
