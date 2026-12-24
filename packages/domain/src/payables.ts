/**
 * Money owed to a supplier or partner.
 *   pending    customer has paid; waiting for delivery
 *   approved   delivery confirmed; waiting for the refund hold to end
 *   payable    released; goes into the next payout
 *   processing in a payout batch
 *   paid       payout confirmed
 */
export const PAYABLE_STATUSES = ['pending', 'approved', 'payable', 'processing', 'paid', 'on_hold', 'disputed', 'reversed', 'clawed_back'] as const
export type PayableStatus = (typeof PAYABLE_STATUSES)[number]

const NEXT: Record<PayableStatus, PayableStatus[]> = {
  pending: ['approved', 'on_hold', 'disputed', 'reversed'],
  approved: ['payable', 'on_hold', 'disputed', 'reversed'],
  payable: ['processing', 'on_hold', 'disputed', 'reversed'],
  processing: ['paid', 'payable'],
  paid: ['clawed_back'],
  on_hold: ['pending', 'approved', 'payable', 'disputed', 'reversed'],
  disputed: ['pending', 'approved', 'payable', 'on_hold', 'reversed'],
  reversed: [],
  clawed_back: [],
}

export function canMovePayable(from: PayableStatus, to: PayableStatus): boolean {
  return NEXT[from].includes(to)
}

/** The status a payable should have now, given delivery and the refund hold. */
export function dueStatus(input: { delivered: boolean; releaseAfter: Date; now: Date }): 'pending' | 'approved' | 'payable' {
  if (!input.delivered) return 'pending'
  return input.now >= input.releaseAfter ? 'payable' : 'approved'
}
