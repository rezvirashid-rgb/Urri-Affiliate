import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { buildWorkflow, calculateCommission, checkStageMove, type CommissionPolicy, customerHealth, expectedValue, leadRisks, matchPartner, ORG_ROLES, priceLines, roleCan, scoreLead, validateBreaks, validatePolicy, volumeDiscount, worstCaseCommission } from '../src/index.ts'

const net = { model: 'net', netPriceMinor: 75_000n } as const
const lines = [
  { name: 'ERP', quantity: 10, unitPriceMinor: 100_000n, unitNetMinor: 75_000n, recurring: true },
  { name: 'Setup', quantity: 1, unitPriceMinor: 500_000n, unitNetMinor: 300_000n, recurring: false },
]
describe('quotes', () => {
  it('bills one-time lines once and keeps the net price whole under a discount', () => {
    expect(priceLines({ lines, discountBps: 1000, terms: net, first: true })).toEqual({ subtotalMinor: 1_500_000n, discountMinor: 150_000n, baseMinor: 1_350_000n, supplierMinor: 1_050_000n })
    expect(priceLines({ lines, discountBps: 0, terms: net, first: false })).toMatchObject({ baseMinor: 1_000_000n, supplierMinor: 750_000n })
  })
  it('shares a discount with a company that sets its own price', () => {
    expect(priceLines({ lines: [lines[0]!], discountBps: 1000, terms: { model: 'share', totalCommissionBps: 2500 }, first: true })).toMatchObject({ baseMinor: 900_000n, supplierMinor: 675_000n })
  })
  it('always divides the subtotal into price and discount', () => {
    fc.assert(fc.property(fc.array(fc.record({ name: fc.constant('x'), quantity: fc.integer({ min: 1, max: 999 }), unitPriceMinor: fc.bigInt({ min: 1n, max: 10n ** 9n }), unitNetMinor: fc.constant(0n), recurring: fc.boolean() }), { minLength: 1 }), fc.integer({ min: 0, max: 10_000 }), (ls, d) => {
      const r = priceLines({ lines: ls, discountBps: d, terms: net, first: true })
      return r.baseMinor + r.discountMinor === r.subtotalMinor && r.baseMinor >= 0n
    }))
  })
  it('refuses a net-price line without its net price', () => expect(() => priceLines({ lines: [{ ...lines[0]!, unitNetMinor: null }], discountBps: 0, terms: net, first: true })).toThrow(/no net price/))
  it('applies the best volume discount reached', () => {
    const breaks = [{ fromQuantity: 10, discountBps: 500 }, { fromQuantity: 50, discountBps: 1000 }]
    expect([9, 10, 50].map((q) => volumeDiscount(breaks, q))).toEqual([0, 500, 1000])
    expect(validateBreaks(breaks)).toEqual([])
    expect(validateBreaks([...breaks].reverse())).not.toEqual([])
  })
})

describe('milestone commission', () => {
  const base = { triggers: [], maxPeriods: null, capMinor: null }
  const policy: CommissionPolicy = { components: [{ ...base, key: 'demo', kind: 'milestone', stage: 'demo', amountMinor: 2_000n }, { ...base, key: 'sale', kind: 'percent', rateBps: 1000, triggers: ['first_sale'] }] }
  it('is valid, is not paid by a customer payment, and counts against the margin', () => {
    expect(validatePolicy(policy)).toEqual([])
    expect(calculateCommission(policy, { trigger: 'first_sale', baseMinor: 100_000n, history: {}, collectedBeforeMinor: 0n }).map((l) => l.key)).toEqual(['sale'])
    expect(worstCaseCommission(policy, 100_000n)).toBe(12_000n)
  })
})

describe('people', () => {
  it('gives each role its own rights', () => {
    expect(roleCan('partner', 'finance', 'money')).toBe(true)
    expect(roleCan('partner', 'sales', 'money')).toBe(false)
    expect(roleCan('partner', 'sales', 'team')).toBe(false)
    expect(roleCan('partner', 'nonsense', 'deals')).toBe(false)
    expect(Object.keys(ORG_ROLES).sort()).toEqual(['customer', 'partner', 'platform'])
    expect(roleCan('customer', 'member', 'team')).toBe(false)
  })
})

describe('custom workflows', () => {
  it('adds won and lost and turns facts into fields', () => {
    const { stages, errors } = buildWorkflow([{ label: 'Site visit', type: 'open', requires: [] }, { label: 'Sample tested', type: 'demo', requires: ['Test date', 'Result'] }])
    expect(errors).toEqual([])
    expect(stages.map((s) => s.key)).toEqual(['site_visit', 'sample_tested', 'won', 'lost'])
    expect(stages[1]!.requires.map((r) => r.input)).toEqual(['date', 'text'])
  })
  it('refuses steps out of order, repeated or empty', () => {
    expect(buildWorkflow([]).errors).not.toEqual([])
    expect(buildWorkflow([{ label: 'A', type: 'open', requires: [] }, { label: 'a', type: 'open', requires: [] }]).errors.join()).toMatch(/own name/)
    expect(buildWorkflow([{ label: 'A', type: 'open', requires: [] }, { label: 'B', type: 'proposal', requires: [] }, { label: 'C', type: 'demo', requires: [] }]).errors.join()).toMatch(/earlier/)
  })
  it('lets only the platform skip a required fact, with a reason', () => {
    const { stages } = buildWorkflow([{ label: 'A', type: 'open', requires: [] }, { label: 'B', type: 'demo', requires: ['Result'] }])
    const move = (actor: 'platform' | 'partner', exceptionReason?: string) => checkStageMove({ workflow: stages, fromKey: 'a', toKey: 'b', actor, control: 'shared', evidence: {}, exceptionReason }).ok
    expect([move('platform'), move('platform', 'Customer saw it at a fair'), move('partner', 'please')]).toEqual([false, true, false])
  })
})

describe('scores', () => {
  const lead = { website: true, regNo: true, phone: true, companyMail: true, requirement: 'x'.repeat(80), expectedMinor: 200n, priceMinor: 100n, buyInDays: 30, industryFits: true }
  it('range from empty to complete leads', () => {
    expect(scoreLead(lead).score).toBe(100)
    expect(scoreLead({ website: false, regNo: false, phone: false, companyMail: false, requirement: 'x', expectedMinor: null, priceMinor: 100n, buyInDays: null, industryFits: false })).toEqual({ score: 0, reasons: [] })
  })
  it('notice a partner registering themselves', () => {
    const base = { contactEmail: 'a@client.test', contactPhone: null, partnerEmails: ['me@p.test'], partnerDomain: 'p.test', samePhoneLeads: 0, rejectedLast90: 0, leadsLast24h: 1 }
    expect(leadRisks(base)).toEqual([])
    expect(leadRisks({ ...base, contactEmail: 'boss@p.test' })).toHaveLength(1)
  })
  it('match partners by experience and place', () => {
    const p = { industries: ['Retail'], segments: ['Small business'], countries: ['BD'], category: 'Software' }
    expect(matchPartner(p, { industries: ['retail'], segments: [], coverage: [], country: 'BD', wonInCategory: 0 })).toEqual({ score: 55, reasons: ['Knows Retail', 'Covers BD'] })
  })
  it('rate customer health and weigh the pipeline', () => {
    expect(customerHealth({ overdueInvoices: 0, openTickets: 0, rating: 5, cancelled: false, undeliveredDays: null }).health).toBe('good')
    expect(customerHealth({ overdueInvoices: 1, openTickets: 0, rating: null, cancelled: false, undeliveredDays: null }).health).toBe('watch')
    expect(customerHealth({ overdueInvoices: 0, openTickets: 0, rating: 1, cancelled: false, undeliveredDays: null }).health).toBe('at_risk')
    expect(expectedValue(10_000n, 'proposal')).toBe(6_000n)
  })
})
