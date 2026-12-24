import { allocate, type Minor } from './money.ts'

export interface Share {
  partnerOrgId: string
  /** Contribution this share rewards, e.g. "Introduced the customer". */
  role: string
  shareBps: number
}

/** Without an agreed split, whoever owns the lead receives the whole commission. */
export function defaultShares(leadOwnerOrgId: string): Share[] {
  return [{ partnerOrgId: leadOwnerOrgId, role: 'Lead owner', shareBps: 10_000 }]
}

export function validateShares(shares: Share[]): string[] {
  const errors: string[] = []
  if (shares.length === 0) errors.push('At least one partner must receive the commission')
  if (new Set(shares.map((s) => s.partnerOrgId)).size !== shares.length) errors.push('Each partner can appear once')
  if (shares.some((s) => !Number.isInteger(s.shareBps) || s.shareBps <= 0)) errors.push('Each share must be above 0%')
  const total = shares.reduce((a, s) => a + s.shareBps, 0)
  if (total !== 10_000) errors.push(`Shares must add up to 100% (currently ${total / 100}%)`)
  return errors
}

export function splitCommission(poolMinor: Minor, shares: Share[]): Array<Share & { amountMinor: Minor }> {
  const errors = validateShares(shares)
  if (errors.length) throw new Error(errors.join('; '))
  const parts = allocate(poolMinor, shares.map((s) => s.shareBps))
  return shares.map((s, i) => ({ ...s, amountMinor: parts[i]! }))
}
