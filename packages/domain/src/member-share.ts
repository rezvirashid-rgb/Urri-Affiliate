import { type Minor, percentOf } from './money.ts'

export type MemberRule = { kind: 'percent'; shareBps: number } | { kind: 'fixed'; amountMinor: Minor; currency: string }

export interface ShareTier { from: bigint; bps: number }

/** The rate of the highest level reached, or the starting rate below the first level. */
export function tierRate(baseBps: number, tiers: ShareTier[], reached: bigint): number {
  return tiers.reduce((rate, t) => (t.from <= reached ? t.bps : rate), baseBps)
}

/** A member's part of one commission. It is never more than the organization received, and odd cents stay with the organization. */
export function memberShare(rule: MemberRule, commissionMinor: Minor, currency: string): Minor {
  if (commissionMinor <= 0n) return 0n
  if (rule.kind === 'percent') return (commissionMinor * BigInt(rule.shareBps)) / 10_000n
  if (rule.currency !== currency) return 0n
  return rule.amountMinor < commissionMinor ? rule.amountMinor : commissionMinor
}
