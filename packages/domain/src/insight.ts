import { percentOf, type Minor } from './money.ts'
import type { StageType } from './workflow.ts'

/** Transparent, rule-based scores. Each one can explain itself, and none decides anything alone. */
export interface Score { score: number; reasons: string[] }
const total = (parts: Array<[points: number, applies: boolean, reason: string]>): Score => {
  const hit = parts.filter(([, applies]) => applies)
  return { score: Math.max(0, Math.min(100, hit.reduce((a, [p]) => a + p, 0))), reasons: hit.map(([, , r]) => r) }
}

export function scoreLead(l: { website: boolean; regNo: boolean; phone: boolean; companyMail: boolean; requirement: string; expectedMinor: Minor | null; priceMinor: Minor; buyInDays: number | null; industryFits: boolean }): Score {
  return total([
    [15, l.website, 'Has a website'], [10, l.regNo, 'Registration number given'], [10, l.phone, 'Phone given'], [15, l.companyMail, 'Company email address'],
    [15, l.requirement.trim().length >= 60, 'Clear requirement'], [15, l.expectedMinor !== null && l.expectedMinor >= l.priceMinor, 'Budget covers the price'],
    [12, l.buyInDays !== null && l.buyInDays <= 90, 'Plans to buy within 3 months'], [8, l.industryFits, 'Industry fits the product'],
  ])
}

/** Signs that deserve a look by the platform team. Never shown to the partner. */
export function leadRisks(l: { contactEmail: string; contactPhone: string | null; partnerEmails: string[]; partnerDomain: string | null; samePhoneLeads: number; rejectedLast90: number; leadsLast24h: number }): string[] {
  const risks: string[] = []
  const domain = l.contactEmail.split('@')[1]
  if (l.partnerEmails.includes(l.contactEmail) || (l.partnerDomain && domain === l.partnerDomain)) risks.push('The contact looks like the partner themselves')
  if (l.contactPhone && l.samePhoneLeads > 0) risks.push('Same phone number as another customer from this partner')
  if (l.rejectedLast90 >= 5) risks.push(`${l.rejectedLast90} leads from this partner were rejected in 90 days`)
  if (l.leadsLast24h >= 20) risks.push(`${l.leadsLast24h} leads from this partner in one day`)
  return risks
}

const overlap = (a: string[], b: string[]) => { const set = new Set(b.map((x) => x.toLowerCase())); return a.filter((x) => set.has(x.toLowerCase())) }

/** How well a partner suits a product, by experience, territory and results. */
export function matchPartner(product: { industries: string[]; segments: string[]; countries: string[]; category: string }, partner: { industries: string[]; segments: string[]; coverage: string[]; country: string; wonInCategory: number }): Score {
  const industries = overlap(product.industries, partner.industries), segments = overlap(product.segments, partner.segments)
  const places = overlap(product.countries, [partner.country, ...partner.coverage])
  return total([
    [40, industries.length > 0, `Knows ${industries.join(', ')}`], [20, segments.length > 0, `Sells to ${segments.join(', ')}`],
    [15, product.countries.length > 0 && places.length > 0, `Covers ${places.join(', ')}`], [25, partner.wonInCategory > 0, `${partner.wonInCategory} won in ${product.category}`],
  ])
}

export type Health = 'good' | 'watch' | 'at_risk'
export function customerHealth(c: { overdueInvoices: number; openTickets: number; rating: number | null; cancelled: boolean; undeliveredDays: number | null; wantsToCancel?: boolean }): { health: Health; reasons: string[] } {
  const bad: string[] = [], warn: string[] = []
  if (c.wantsToCancel) bad.push('Asked to cancel')
  if (c.cancelled) bad.push('Cancelled an order')
  if (c.overdueInvoices > 0) (c.overdueInvoices > 1 ? bad : warn).push(`${c.overdueInvoices} overdue ${c.overdueInvoices === 1 ? 'invoice' : 'invoices'}`)
  if (c.rating !== null && c.rating <= 2) bad.push(`Rated ${c.rating} out of 5`)
  if (c.openTickets > 0) (c.openTickets > 2 ? bad : warn).push(`${c.openTickets} open support ${c.openTickets === 1 ? 'request' : 'requests'}`)
  if (c.undeliveredDays !== null && c.undeliveredDays > 14) warn.push('Delivery is late')
  return { health: bad.length ? 'at_risk' : warn.length ? 'watch' : 'good', reasons: [...bad, ...warn] }
}

/** Starting assumptions, to be replaced by the platform's own results once there are enough closed deals. */
export const STAGE_CHANCE: Record<StageType, number> = { open: 1000, qualified: 2500, demo: 4000, proposal: 6000, negotiation: 7500, won: 10_000, lost: 0 }
export const expectedValue = (valueMinor: Minor, stage: StageType): Minor => percentOf(valueMinor, STAGE_CHANCE[stage])
