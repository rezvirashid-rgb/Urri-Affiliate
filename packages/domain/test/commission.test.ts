import { describe, expect, it } from 'vitest'
import { calculateCommission, checkMargin, splitPayment, supplierDue, validatePolicy, worstCaseCommission, type CommissionPolicy, type Trigger } from '../src/index.ts'

const lifetime10: CommissionPolicy = { components: [{ key: 'life', kind: 'percent', rateBps: 1000, triggers: ['first_sale', 'recurring'], maxPeriods: null, capMinor: null }] }
const run = (policy: CommissionPolicy, periods: number, base: bigint) => {
  const history: Record<string, { periods: number; earnedMinor: bigint }> = {}
  let collected = 0n, total = 0n
  for (let i = 0; i < periods; i++) {
    const trigger: Trigger = i === 0 ? 'first_sale' : 'recurring'
    for (const l of calculateCommission(policy, { trigger, baseMinor: base, history, collectedBeforeMinor: collected })) {
      const h = (history[l.key] ??= { periods: 0, earnedMinor: 0n })
      h.periods++; h.earnedMinor += l.amountMinor; total += l.amountMinor
    }
    collected += base
  }
  return total
}

describe('commission', () => {
  it('pays $3,600 on $1,000 a month at 10% for 36 months', () => expect(run(lifetime10, 36, 100_000n)).toBe(360_000n))
  it('stops at a period limit', () => {
    const p: CommissionPolicy = { components: [{ ...lifetime10.components[0]!, maxPeriods: 12 }] }
    expect(run(p, 36, 100_000n)).toBe(120_000n)
  })
  it('stops exactly at a cap', () => {
    const p: CommissionPolicy = { components: [{ ...lifetime10.components[0]!, capMinor: 25_000n }] }
    expect(run(p, 36, 100_000n)).toBe(25_000n)
  })
  it('combines a fixed fee with a recurring rate', () => {
    const p: CommissionPolicy = { components: [{ key: 'fee', kind: 'fixed', amountMinor: 5_000n, triggers: ['first_sale'], maxPeriods: 1, capMinor: null }, { ...lifetime10.components[0]!, triggers: ['recurring'] }] }
    expect(run(p, 3, 100_000n)).toBe(25_000n)
  })
  it('applies a tier only to revenue above its threshold', () => {
    const p: CommissionPolicy = { components: [{ key: 't', kind: 'tiered', tiers: [{ fromMinor: 0n, rateBps: 1000 }, { fromMinor: 150_000n, rateBps: 1500 }], triggers: ['first_sale', 'recurring'], maxPeriods: null, capMinor: null }] }
    // 1,500 at 10% + 1,500 at 15%
    expect(run(p, 3, 100_000n)).toBe(15_000n + 22_500n)
    expect(worstCaseCommission(p, 100_000n)).toBe(15_000n)
  })
  it('rejects unusable policies', () => {
    expect(validatePolicy({ components: [] })).toHaveLength(1)
    expect(validatePolicy({ components: [{ key: 'x', kind: 'percent', rateBps: 10_001, triggers: [], maxPeriods: 0, capMinor: 0n }] })).toHaveLength(4)
    expect(validatePolicy({ components: [{ key: 'x', kind: 'tiered', tiers: [{ fromMinor: 5n, rateBps: 1 }, { fromMinor: 5n, rateBps: 2 }], triggers: ['renewal'], maxPeriods: null, capMinor: null }] })).toHaveLength(2)
  })
})

describe('the two $1,000 pricing examples', () => {
  const pct = (bps: number): CommissionPolicy => ({ components: [{ key: 'c', kind: 'percent', rateBps: bps, triggers: ['first_sale'], maxPeriods: null, capMinor: null }] })
  const divide = (terms: Parameters<typeof supplierDue>[0], bps: number) => {
    const partner = calculateCommission(pct(bps), { trigger: 'first_sale', baseMinor: 100_000n, history: {}, collectedBeforeMinor: 0n }).map((l) => l.amountMinor)
    return splitPayment({ baseMinor: 100_000n, taxMinor: 0n, supplierMinor: supplierDue(terms, 100_000n, 1), partnerMinor: partner })
  }
  it('net price: 750 / 100 / 150', () => expect(divide({ model: 'net', netPriceMinor: 75_000n }, 1000)).toMatchObject({ supplierMinor: 75_000n, partnerMinor: [10_000n], marginMinor: 15_000n }))
  it('company sets price: 750 / 150 / 100', () => expect(divide({ model: 'share', totalCommissionBps: 2500 }, 1500)).toMatchObject({ supplierMinor: 75_000n, partnerMinor: [15_000n], marginMinor: 10_000n }))
  it('margin guard blocks a price that would lose money', () => {
    const s = { minMarginBps: 500, gatewayAllowanceBps: 300 }
    expect(checkMargin(100_000n, { model: 'net', netPriceMinor: 75_000n }, pct(1000), s).ok).toBe(true)
    expect(checkMargin(85_000n, { model: 'net', netPriceMinor: 75_000n }, pct(1000), s).ok).toBe(false)
  })
})
