import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { allocate, formatMoney, parseMoney, percentOf, splitCommission, splitPayment, splitRefund } from '../src/index.ts'

const amount = fc.bigInt({ min: 0n, max: 10n ** 15n })

describe('money', () => {
  it('parses and formats using each currency’s own precision', () => {
    expect(parseMoney('1,250.5', 'USD')).toBe(125050n)
    expect(formatMoney(125050n, 'BDT')).toBe('BDT 1,250.50')
    expect(formatMoney(parseMoney('1500', 'JPY'), 'JPY')).toBe('JPY 1,500')
    expect(formatMoney(-5n, 'KWD')).toBe('-KWD 0.005')
    expect(() => parseMoney('1.005', 'USD')).toThrow(/2 decimal/)
    expect(() => parseMoney('-1', 'USD')).toThrow()
  })
  it('rounds half up', () => {
    expect(percentOf(5n, 1000)).toBe(1n)
    expect(percentOf(4n, 1000)).toBe(0n)
  })
  it('allocates without losing or inventing a unit', () => {
    fc.assert(fc.property(amount, fc.array(fc.integer({ min: 0, max: 10_000 }), { minLength: 1, maxLength: 8 }).filter((w) => w.some((x) => x > 0)), (a, w) => {
      const parts = allocate(a, w)
      expect(parts.reduce((x, y) => x + y, 0n)).toBe(a)
      expect(parts.every((p) => p >= 0n)).toBe(true)
    }))
  })
})

describe('partner split', () => {
  it('handles the 60/20/20 example', () => {
    const shares = [{ partnerOrgId: 'a', role: 'Introduced', shareBps: 6000 }, { partnerOrgId: 'b', role: 'Demo', shareBps: 2000 }, { partnerOrgId: 'c', role: 'Closed', shareBps: 2000 }]
    expect(splitCommission(10_001n, shares).map((s) => s.amountMinor)).toEqual([6001n, 2000n, 2000n])
  })
  it('refuses shares that do not reach 100%', () => {
    expect(() => splitCommission(100n, [{ partnerOrgId: 'a', role: 'x', shareBps: 9999 }])).toThrow(/100%/)
  })
})

describe('refunds', () => {
  it('any run of partial refunds reaching the total reverses every share exactly', () => {
    fc.assert(fc.property(
      fc.bigInt({ min: 1n, max: 10n ** 12n }), fc.integer({ min: 0, max: 3000 }), fc.integer({ min: 0, max: 9000 }),
      fc.array(fc.integer({ min: 0, max: 3000 }), { minLength: 1, maxLength: 4 }), fc.array(fc.integer({ min: 1, max: 99 }), { maxLength: 6 }),
      (base, tax, supplier, partners, cuts) => {
        const original = splitPayment({ baseMinor: base, taxMinor: percentOf(base, tax), supplierMinor: percentOf(base, supplier), partnerMinor: partners.map((p) => percentOf(base, p)) })
        let done = 0n
        const sum = { tax: 0n, supplier: 0n, partner: partners.map(() => 0n), margin: 0n }
        const step = (r: bigint) => {
          if (r <= 0n) return
          const s = splitRefund(original, done, r)
          expect(s.taxMinor + s.supplierMinor + s.partnerMinor.reduce((a, b) => a + b, 0n) + s.marginMinor).toBe(r)
          done += r
          sum.tax += s.taxMinor; sum.supplier += s.supplierMinor; sum.margin += s.marginMinor
          s.partnerMinor.forEach((p, i) => { sum.partner[i]! += p })
        }
        for (const c of cuts) step(((original.totalMinor - done) * BigInt(c)) / 100n)
        step(original.totalMinor - done)
        expect(sum).toEqual({ tax: original.taxMinor, supplier: original.supplierMinor, partner: original.partnerMinor, margin: original.marginMinor })
      }))
  })
  it('refuses to refund more than was paid', () => {
    const s = splitPayment({ baseMinor: 100n, taxMinor: 0n, supplierMinor: 70n, partnerMinor: [10n] })
    expect(() => splitRefund(s, 60n, 41n)).toThrow(/more than/)
  })
})
