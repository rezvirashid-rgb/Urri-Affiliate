/**
 * Money is a whole number of minor units (cents, poisha) plus a currency code.
 * Amounts are bigint so they can never pick up floating-point error, and
 * nothing in this library converts between currencies.
 */
export type Minor = bigint

/** ISO 4217 currencies whose minor unit is not 2 decimals. */
const EXPONENTS: Record<string, number> = {
  JPY: 0, KRW: 0, VND: 0, CLP: 0, ISK: 0, UGX: 0, XAF: 0, XOF: 0,
  BHD: 3, KWD: 3, OMR: 3, JOD: 3, TND: 3, IQD: 3, LYD: 3,
}

export const BPS = 10_000n

export function exponentOf(currency: string): number {
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`Invalid currency code: ${currency}`)
  return EXPONENTS[currency] ?? 2
}

/** Parse a human amount such as "1,250.50" into minor units. Rejects excess precision. */
export function parseMoney(input: string, currency: string): Minor {
  const exp = exponentOf(currency)
  const m = /^(\d+)(?:\.(\d+))?$/.exec(input.replace(/,/g, '').trim())
  if (!m) throw new Error(`Invalid amount: ${input}`)
  const fraction = m[2] ?? ''
  if (fraction.length > exp) throw new Error(`${currency} allows at most ${exp} decimal places`)
  return BigInt(m[1]! + fraction.padEnd(exp, '0'))
}

export function formatMoney(minor: Minor, currency: string): string {
  const exp = exponentOf(currency)
  const negative = minor < 0n
  const digits = (negative ? -minor : minor).toString().padStart(exp + 1, '0')
  const whole = digits.slice(0, digits.length - exp).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const fraction = exp ? `.${digits.slice(-exp)}` : ''
  return `${negative ? '-' : ''}${currency} ${whole}${fraction}`
}

/** amount × bps ÷ 10,000, rounded half up. Amount must not be negative. */
export function percentOf(amount: Minor, bps: number): Minor {
  if (amount < 0n) throw new Error('percentOf expects a non-negative amount')
  assertBps(bps)
  return (amount * BigInt(bps) + BPS / 2n) / BPS
}

export function assertBps(bps: number): void {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) throw new Error(`Rate out of range: ${bps}`)
}

/**
 * Divide an amount by weight so the parts always sum to exactly the amount.
 * Leftover minor units go to the largest remainders, earliest first on a tie.
 */
export function allocate(amount: Minor, weights: readonly number[]): Minor[] {
  if (amount < 0n) throw new Error('allocate expects a non-negative amount')
  if (weights.some((w) => !Number.isInteger(w) || w < 0)) throw new Error('Weights must be whole and non-negative')
  const total = BigInt(weights.reduce((a, b) => a + b, 0))
  if (total === 0n) throw new Error('At least one weight must be positive')
  const parts = weights.map((w) => (amount * BigInt(w)) / total)
  const order = weights
    .map((w, i) => ({ i, remainder: (amount * BigInt(w)) % total }))
    .sort((a, b) => (a.remainder === b.remainder ? a.i - b.i : a.remainder > b.remainder ? -1 : 1))
  let left = amount - parts.reduce((a, b) => a + b, 0n)
  for (const { i } of order) {
    if (left === 0n) break
    parts[i]! += 1n
    left -= 1n
  }
  return parts
}
