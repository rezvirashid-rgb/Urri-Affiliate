export type FindingKind = 'supplier_name' | 'email' | 'phone' | 'link'
export interface Finding { kind: FindingKind; match: string }

// "name (at) site (dot) com" is the usual way around a filter, so it is folded back first.
const unmask = (s: string) =>
  s.normalize('NFKC').replace(/[\u200B-\u200F\u2060\uFEFF]/g, '')
    .replace(/\s*[([{]\s*(?:at|@)\s*[)\]}]\s*/gi, '@').replace(/\s*[([{]\s*(?:dot|\.)\s*[)\]}]\s*/gi, '.')
const squash = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/giu
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|co|ai|app|dev|biz|info|me|xyz|bd|in|uk|sg|eu|de|us)\b(?:\/\S*)?/gi
const PHONE = /\+?\d(?:[\s().-]*\d){7,14}/g

export interface ScreenOptions {
  /** Names, brands and domains that would reveal the supplier. Empty for supplier-branded products. */
  supplierIdentifiers?: string[]
}

/**
 * Finds text that would reveal a hidden supplier or move the conversation off the platform.
 * It catches ordinary and lightly disguised details. It cannot catch every deliberate trick,
 * so agreements and coordinator spot checks still matter.
 */
export function screenText(text: string, options: ScreenOptions = {}): Finding[] {
  const clean = unmask(text)
  const findings: Finding[] = []
  const add = (kind: FindingKind, match: string) => {
    if (!findings.some((f) => f.kind === kind && f.match === match)) findings.push({ kind, match })
  }
  const emails = clean.match(EMAIL) ?? []
  emails.forEach((m) => add('email', m))
  let rest = clean
  emails.forEach((m) => { rest = rest.replaceAll(m, ' ') })
  for (const m of rest.match(LINK) ?? []) add('link', m)
  for (const m of rest.match(PHONE) ?? []) {
    // Dates and money amounts are not phone numbers.
    if (/^\d{4}-\d{2}-\d{2}(?:[\s.-]|$)/.test(m) && m.replace(/\D/g, '').length <= 8) continue
    add('phone', m.trim())
  }

  const squashed = squash(clean)
  const words = ` ${clean.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `
  for (const id of options.supplierIdentifiers ?? []) {
    const key = squash(id)
    if (key.length < 2) continue
    // Short names must match a whole word; longer ones are also found inside or across words.
    const phrase = ` ${id.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
    if (words.includes(phrase) || (key.length >= 6 && squashed.includes(key))) add('supplier_name', id)
  }
  return findings
}

/** Everything to look for: legal name, name without "Ltd", registered domains and extra brand words. */
export function supplierIdentifiers(input: { name: string; website?: string | null; extra?: string[] }): string[] {
  const short = input.name.replace(/[.,]/g, ' ').replace(/\b(ltd|limited|llc|inc|corp|corporation|plc|pvt|private|gmbh|pte)\b/gi, ' ').replace(/\s+/g, ' ').trim()
  const host = input.website?.toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split('/')[0]
  return [...new Set([input.name, short, host, host?.split('.')[0], ...(input.extra ?? [])].filter((v): v is string => !!v?.trim()))]
}
