import { assertBps, percentOf, type Minor } from './money.ts'

export const TRIGGERS = ['first_sale', 'recurring', 'renewal', 'upsell', 'cross_sell'] as const
export type Trigger = (typeof TRIGGERS)[number]

export interface Tier {
  /** Lifetime collected revenue at which this rate starts. The first tier starts at 0. */
  fromMinor: Minor
  rateBps: number
}

interface ComponentBase {
  /** Stable name, unique inside a policy. */
  key: string
  triggers: Trigger[]
  /** Stop after this many paid invoices. null means no limit: a lifetime commission. */
  maxPeriods: number | null
  /** Most this component can ever pay for one entitlement. null means no cap. */
  capMinor: Minor | null
}
export type CommissionComponent =
  | (ComponentBase & { kind: 'percent'; rateBps: number; campaign?: boolean })
  | (ComponentBase & { kind: 'fixed'; amountMinor: Minor })
  | (ComponentBase & { kind: 'tiered'; tiers: Tier[] })
  /** Paid once from the platform's margin when a deal reaches a step, before any sale. The platform confirms each one. */
  | (ComponentBase & { kind: 'milestone'; stage: 'qualified' | 'demo'; amountMinor: Minor })

export interface CommissionPolicy {
  components: CommissionComponent[]
}

export interface CommissionContext {
  trigger: Trigger
  /** Money actually received, excluding tax. */
  baseMinor: Minor
  /** For each component: matching invoices already paid, and commission already earned. */
  history: Record<string, { periods: number; earnedMinor: Minor }>
  /** Revenue collected for this partner and product before this payment. Drives tiers. */
  collectedBeforeMinor: Minor
}

export interface CommissionLine {
  key: string
  kind: CommissionComponent['kind']
  amountMinor: Minor
  explanation: string
}

export function validatePolicy(policy: CommissionPolicy): string[] {
  const errors: string[] = []
  const seen = new Set<string>()
  if (policy.components.length === 0) errors.push('Add at least one commission component')
  for (const c of policy.components) {
    if (seen.has(c.key)) errors.push(`Component "${c.key}" appears twice`)
    seen.add(c.key)
    if (c.triggers.length === 0 && c.kind !== 'milestone') errors.push(`${c.key}: choose when it applies`)
    if (c.maxPeriods !== null && (!Number.isInteger(c.maxPeriods) || c.maxPeriods < 1)) errors.push(`${c.key}: period limit must be 1 or more`)
    if (c.capMinor !== null && c.capMinor <= 0n) errors.push(`${c.key}: cap must be above zero`)
    if (c.kind === 'percent' && !validRate(c.rateBps)) errors.push(`${c.key}: rate must be between 0% and 100%`)
    if ((c.kind === 'fixed' || c.kind === 'milestone') && c.amountMinor <= 0n) errors.push(`${c.key}: amount must be above zero`)
    if (c.kind === 'tiered') {
      if (c.tiers[0]?.fromMinor !== 0n) errors.push(`${c.key}: the first tier must start at 0`)
      c.tiers.forEach((t, i) => {
        if (!validRate(t.rateBps)) errors.push(`${c.key}: tier ${i + 1} rate must be between 0% and 100%`)
        if (i > 0 && t.fromMinor <= c.tiers[i - 1]!.fromMinor) errors.push(`${c.key}: tiers must be in ascending order`)
      })
    }
  }
  return errors
}

function validRate(bps: number): boolean {
  try { assertBps(bps); return true } catch { return false }
}

export function calculateCommission(policy: CommissionPolicy, ctx: CommissionContext): CommissionLine[] {
  const lines: CommissionLine[] = []
  for (const c of policy.components) {
    if (c.kind === 'milestone' || !c.triggers.includes(ctx.trigger)) continue
    const past = ctx.history[c.key] ?? { periods: 0, earnedMinor: 0n }
    if (c.maxPeriods !== null && past.periods >= c.maxPeriods) continue

    let amount: Minor
    let explanation: string
    if (c.kind === 'percent') {
      amount = percentOf(ctx.baseMinor, c.rateBps)
      explanation = `${c.rateBps / 100}% of money received${c.campaign ? ', campaign rate' : ''}`
    } else if (c.kind === 'fixed') {
      amount = c.amountMinor
      explanation = 'Fixed amount'
    } else {
      amount = tieredAmount(c.tiers, ctx.collectedBeforeMinor, ctx.baseMinor)
      explanation = 'Tiered rate on lifetime revenue'
    }
    if (c.capMinor !== null) {
      const room = c.capMinor - past.earnedMinor
      if (amount > room) {
        amount = room > 0n ? room : 0n
        explanation += ', limited by cap'
      }
    }
    if (amount > 0n) lines.push({ key: c.key, kind: c.kind, amountMinor: amount, explanation })
  }
  return lines
}

/** Each slice of revenue earns the rate of the tier it falls in. Reaching a tier never re-rates the past. */
function tieredAmount(tiers: Tier[], before: Minor, base: Minor): Minor {
  const end = before + base
  let total = 0n
  tiers.forEach((tier, i) => {
    const from = tier.fromMinor > before ? tier.fromMinor : before
    const next = tiers[i + 1]?.fromMinor
    const to = next !== undefined && next < end ? next : end
    if (to > from) total += percentOf(to - from, tier.rateBps)
  })
  return total
}

/** A campaign rate replaces a percentage that is lower than it. It never lowers what the terms already pay. */
export function withCampaignRate(policy: CommissionPolicy, bps: number | null | undefined): CommissionPolicy {
  if (!bps) return policy
  return { ...policy, components: policy.components.map((c) => (c.kind === 'percent' && bps > c.rateBps ? { ...c, rateBps: bps, campaign: true } : c)) }
}

const milestoneTotal = (policy: CommissionPolicy): Minor => policy.components.reduce((sum, c) => (c.kind === 'milestone' ? sum + c.amountMinor : sum), 0n)

/** The most a policy could pay on one invoice of this size, across all triggers. Used by the margin guard. */
export function worstCaseCommission(policy: CommissionPolicy, baseMinor: Minor): Minor {
  let worst = 0n
  for (const trigger of TRIGGERS) {
    let sum = trigger === 'first_sale' ? milestoneTotal(policy) : 0n
    for (const c of policy.components) {
      if (c.kind === 'milestone' || !c.triggers.includes(trigger)) continue
      const amount =
        c.kind === 'fixed' ? c.amountMinor
        : percentOf(baseMinor, c.kind === 'percent' ? c.rateBps : Math.max(...c.tiers.map((t) => t.rateBps)))
      sum += c.capMinor !== null && amount > c.capMinor ? c.capMinor : amount
    }
    if (sum > worst) worst = sum
  }
  return worst
}
