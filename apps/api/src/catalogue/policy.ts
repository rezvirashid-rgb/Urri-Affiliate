import { type CommissionComponent, type CommissionPolicy, parseMoney, TRIGGERS, validatePolicy } from '@app/domain'
import { z } from 'zod'
import { RuleError } from '../shared/core.ts'
import { amount, bps } from '../shared/http.ts'

/** Commission terms as entered in a form: amounts in normal units, rates in basis points. */
const common = {
  key: z.string().trim().min(1).max(60), triggers: z.array(z.enum(TRIGGERS)).min(1, 'Choose when it applies'),
  maxPeriods: z.number().int().min(1).nullable().default(null), cap: amount.nullable().default(null),
}
export const PolicyInput = z.array(z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('percent'), rateBps: bps, ...common }),
  z.object({ kind: z.literal('fixed'), amount, ...common }),
  // `rateBps` is the rate from the first payment, so a form only has to list the steps above it.
  z.object({ kind: z.literal('tiered'), rateBps: bps.optional(), tiers: z.array(z.object({ from: amount, rateBps: bps })).min(1, 'Add at least one step'), ...common }),
  z.object({ kind: z.literal('milestone'), stage: z.enum(['qualified', 'demo']), amount, ...common, triggers: z.array(z.enum(TRIGGERS)).default([]).transform(() => []) }),
])).min(1, 'Add at least one commission component')

export function money(value: string, currency: string): bigint {
  try { return parseMoney(value, currency) } catch (e) { throw new RuleError((e as Error).message) }
}

export function buildPolicy(input: z.infer<typeof PolicyInput>, currency: string): CommissionPolicy {
  const components = input.map((c): CommissionComponent => {
    const base = { key: c.key, triggers: c.triggers, maxPeriods: c.maxPeriods, capMinor: c.cap === null ? null : money(c.cap, currency) }
    if (c.kind === 'percent') return { ...base, kind: 'percent', rateBps: c.rateBps }
    if (c.kind === 'fixed') return { ...base, kind: 'fixed', amountMinor: money(c.amount, currency) }
    if (c.kind === 'milestone') return { ...base, maxPeriods: 1, capMinor: null, kind: 'milestone', stage: c.stage, amountMinor: money(c.amount, currency) }
    return { ...base, kind: 'tiered', tiers: [...(c.rateBps === undefined ? [] : [{ fromMinor: 0n, rateBps: c.rateBps }]), ...c.tiers.map((t) => ({ fromMinor: money(t.from, currency), rateBps: t.rateBps }))] }
  })
  const errors = validatePolicy({ components })
  if (errors.length) throw new RuleError(errors.join('; '))
  return { components }
}

/** JSON cannot hold bigint, so amounts are stored as strings and restored here. */
export function readPolicy(components: any[]): CommissionPolicy {
  return {
    components: components.map((c) => ({
      ...c, capMinor: c.capMinor === null ? null : BigInt(c.capMinor),
      ...((c.kind === 'fixed' || c.kind === 'milestone') && { amountMinor: BigInt(c.amountMinor) }),
      ...(c.kind === 'tiered' && { tiers: c.tiers.map((t: any) => ({ fromMinor: BigInt(t.fromMinor), rateBps: t.rateBps })) }),
    })),
  }
}
