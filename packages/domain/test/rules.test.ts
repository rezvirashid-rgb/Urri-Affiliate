import { describe, expect, it } from 'vitest'
import { addBusinessDays, addMonths, canMoveLead, canMovePayable, checkStageMove, customerKeys, dueStatus, matchCustomer, protectionUntil, screenText, supplierIdentifiers, WORKFLOW_TEMPLATES } from '../src/index.ts'

describe('duplicate customers', () => {
  const base = { name: 'ABC Manufacturing Ltd.', country: 'BD', website: 'https://www.abc-mfg.com/about', email: 'karim@abc-mfg.com' }
  const m = (o: object) => matchCustomer(customerKeys(base), customerKeys({ ...base, website: null, email: null, ...o }))
  it('matches the same domain, however it is written', () => expect(m({ name: 'Something else', website: 'abc-mfg.com' })).toBe('exact'))
  it('uses a company mailbox as a domain', () => expect(m({ name: 'Else', email: 'other@abc-mfg.com' })).toBe('exact'))
  it('treats similar names in one country as needing review', () => {
    expect(m({ name: 'ABC Manufacturing' })).toBe('similar')
    expect(m({ name: 'ABC Manufacturers Limited' })).toBe('similar')
    expect(m({ name: 'ABC Manufacturing', country: 'SG' })).toBe('none')
    expect(m({ name: 'Delta Foods' })).toBe('none')
  })
  it('does not link strangers who share a public mail provider', () => {
    expect(matchCustomer(customerKeys({ name: 'Rose Traders', country: 'BD', email: 'a@gmail.com' }), customerKeys({ name: 'Delta Foods', country: 'BD', email: 'b@gmail.com' }))).toBe('none')
  })
})

describe('message screening', () => {
  const ids = supplierIdentifiers({ name: 'Orbit Systems Ltd.', website: 'https://orbitsys.io', extra: ['OrbitERP'] })
  const kinds = (t: string, i = ids) => screenText(t, { supplierIdentifiers: i }).map((f) => f.kind)
  it.each([
    ['Orbit Systems will call you', 'supplier_name'],
    ['we are O.r.b.i.t Systems', 'supplier_name'],
    ['log in to orbiterp', 'supplier_name'],
    ['write to me at sam@example.com', 'email'],
    ['sam (at) example (dot) com', 'email'],
    ['see www.example.org/demo', 'link'],
    ['call +880 1711-000000', 'phone'],
  ])('flags: %s', (text, kind) => expect(kinds(text)).toContain(kind))
  it.each([
    'The demo is on 2026-12-15 at 10:30 for 120 users in 5 branches.',
    'Budget is USD 12,000.00 per year. Invoice INV-1004 is paid.',
    'The satellite orbit is stable.',
    'Yes. Ok. Thanks.',
  ])('passes: %s', (text) => expect(kinds(text)).toEqual([]))
  it('allows the name when the product carries the company brand', () => expect(kinds('Orbit Systems will call you', [])).toEqual([]))
})

describe('workflow', () => {
  const workflow = WORKFLOW_TEMPLATES.subscription!.stages
  const move = (o: object) => checkStageMove({ workflow, fromKey: 'qualified', toKey: 'demo_done', actor: 'partner', control: 'shared', evidence: { demoDate: '2026-12-15', outcome: 'Wants a quote' }, ...o })
  it('needs a demo date and outcome', () => {
    expect(move({}).ok).toBe(true)
    expect(move({ evidence: { demoDate: '2026-12-15' } })).toEqual({ ok: false, error: 'Record first: Outcome' })
  })
  it('lets only the platform confirm a win', () => {
    expect(move({ toKey: 'won' }).ok).toBe(false)
    expect(move({ toKey: 'won', actor: 'platform' }).ok).toBe(true)
  })
  it('respects who controls the sale', () => {
    expect(move({ control: 'supplier_led' }).ok).toBe(false)
    expect(move({ control: 'supplier_led', actor: 'platform' }).ok).toBe(true)
  })
  it('keeps closed deals closed', () => expect(move({ fromKey: 'lost' }).ok).toBe(false))
})

describe('dates and statuses', () => {
  it('uses the local weekend', () => {
    const thu = new Date('2026-12-24T09:00:00Z')
    expect(addBusinessDays(thu, 1, 'BD').toISOString().slice(0, 10)).toBe('2026-12-27')
    expect(addBusinessDays(thu, 3, 'US').toISOString().slice(0, 10)).toBe('2026-12-29')
  })
  it('clamps month ends without drifting', () => {
    const jan31 = new Date('2027-01-31T00:00:00Z')
    expect(addMonths(jan31, 1).toISOString().slice(0, 10)).toBe('2027-02-28')
    expect(addMonths(jan31, 2).toISOString().slice(0, 10)).toBe('2027-03-31')
  })
  it('caps lead protection', () => {
    const submittedAt = new Date('2026-01-01T00:00:00Z')
    const p = (d: string) => protectionUntil({ submittedAt, lastActivityAt: new Date(d), days: 90, maxDays: 180 }).toISOString().slice(0, 10)
    expect(p('2026-01-01T00:00:00Z')).toBe('2026-04-01')
    expect(p('2026-06-01T00:00:00Z')).toBe('2026-06-30')
  })
  it('releases money only after delivery and the hold', () => {
    const releaseAfter = new Date('2026-02-01T00:00:00Z')
    expect(dueStatus({ delivered: false, releaseAfter, now: new Date('2027-01-01') })).toBe('pending')
    expect(dueStatus({ delivered: true, releaseAfter, now: new Date('2026-01-31') })).toBe('approved')
    expect(dueStatus({ delivered: true, releaseAfter, now: releaseAfter })).toBe('payable')
  })
  it('never reopens finished records', () => {
    expect(canMovePayable('paid', 'payable')).toBe(false)
    expect(canMovePayable('reversed', 'payable')).toBe(false)
    expect(canMoveLead('rejected', 'accepted')).toBe(false)
  })
})
