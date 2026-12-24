const DAY = 86_400_000

/** Friday–Saturday weekends. Everywhere else is treated as Saturday–Sunday. */
const FRI_SAT = new Set(['BD', 'BH', 'DZ', 'EG', 'IQ', 'JO', 'KW', 'LY', 'OM', 'QA', 'SA', 'SD', 'SY', 'YE'])

/** Adds working days using the country's weekend. Public holidays are not considered. */
export function addBusinessDays(from: Date, days: number, country: string): Date {
  const weekend = FRI_SAT.has(country) ? [5, 6] : [6, 0]
  const d = new Date(from)
  let left = days
  while (left > 0) {
    d.setTime(d.getTime() + DAY)
    if (!weekend.includes(d.getUTCDay())) left--
  }
  return d
}

export function addDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * DAY)
}

/** Same day of a later month, clamped to that month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(anchor: Date, months: number): Date {
  const y = anchor.getUTCFullYear()
  const m = anchor.getUTCMonth() + months
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  const out = new Date(anchor)
  out.setUTCFullYear(y, m, Math.min(anchor.getUTCDate(), last))
  return out
}
