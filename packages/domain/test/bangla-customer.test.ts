import { describe, expect, it } from 'vitest'
import { toBangla } from '../src/bangla.ts'

describe('a customer buys in Bangla', () => {
  it('US-239 translates every step from the quote to the receipt', () => {
    for (const text of ['Waiting for your answer', 'What is included', 'Accept quote', 'Your full name', 'Your role', 'I may decide this for', 'Accepted. Your order has started.', 'See your order and first invoice', 'Pay now', 'Total', 'Thank you. Your payment has been received.', 'Invoice INV-1071', '24 Sept 2026'])
      expect(toBangla(text), text).not.toBe(text)
  })
})
