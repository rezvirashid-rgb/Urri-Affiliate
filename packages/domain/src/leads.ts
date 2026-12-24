import { addDays } from './calendar.ts'

export const LEAD_STATUSES = ['submitted', 'info_requested', 'accepted', 'rejected', 'expired'] as const
export type LeadStatus = (typeof LEAD_STATUSES)[number]

const NEXT: Record<LeadStatus, LeadStatus[]> = {
  submitted: ['info_requested', 'accepted', 'rejected', 'expired'],
  info_requested: ['submitted', 'accepted', 'rejected', 'expired'],
  accepted: ['expired'],
  rejected: [],
  expired: [],
}
export const canMoveLead = (from: LeadStatus, to: LeadStatus): boolean => NEXT[from].includes(to)

export interface CustomerKeys {
  nameKey: string
  country: string
  domain: string | null
  regNo: string | null
  email: string | null
}

const LEGAL_SUFFIXES = /\b(ltd|limited|llc|inc|incorporated|corp|corporation|co|company|plc|pvt|private|gmbh|sdn|bhd|pte|sa|srl|bv|ag|group)\b/g
/** Shared mailbox providers identify a person, not a company, so their domains never match two customers. */
const PUBLIC_MAIL = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com', 'icloud.com', 'proton.me', 'protonmail.com', 'aol.com'])

export function nameKey(name: string): string {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(LEGAL_SUFFIXES, ' ').replace(/\s+/g, ' ').trim()
}

export function domainKey(website: string | null | undefined): string | null {
  if (!website?.trim()) return null
  const host = website.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#:]/)[0]!
  return /^[^\s@]+\.[^\s@.]{2,}$/.test(host) ? host : null
}

export function customerKeys(input: { name: string; country: string; website?: string | null; regNo?: string | null; email?: string | null }): CustomerKeys {
  const email = input.email?.trim().toLowerCase() || null
  const mailDomain = email?.split('@')[1] ?? null
  return {
    nameKey: nameKey(input.name),
    country: input.country,
    domain: domainKey(input.website) ?? (mailDomain && !PUBLIC_MAIL.has(mailDomain) ? mailDomain : null),
    regNo: input.regNo?.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase() || null,
    email,
  }
}

export type MatchLevel = 'exact' | 'similar' | 'none'

export function matchCustomer(a: CustomerKeys, b: CustomerKeys): MatchLevel {
  if (a.domain && a.domain === b.domain) return 'exact'
  if (a.regNo && a.regNo === b.regNo && a.country === b.country) return 'exact'
  if (a.email && a.email === b.email) return 'exact'
  if (a.country === b.country && a.nameKey && b.nameKey && similarity(a.nameKey, b.nameKey) >= 0.6) return 'similar'
  return 'none'
}

/** Sørensen–Dice on character pairs: 1 is identical, 0 has nothing in common. */
function similarity(a: string, b: string): number {
  if (a === b) return 1
  const pairs = (s: string) => {
    const m = new Map<string, number>()
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1)
    return m
  }
  const pa = pairs(a), pb = pairs(b)
  let hits = 0
  for (const [k, n] of pa) hits += Math.min(n, pb.get(k) ?? 0)
  const size = a.length - 1 + (b.length - 1)
  return size > 0 ? (2 * hits) / size : 0
}

/** Activity extends protection, but never past the maximum counted from submission. */
export function protectionUntil(input: { submittedAt: Date; lastActivityAt: Date; days: number; maxDays: number }): Date {
  const extended = addDays(input.lastActivityAt, input.days)
  const limit = addDays(input.submittedAt, input.maxDays)
  return extended < limit ? extended : limit
}
