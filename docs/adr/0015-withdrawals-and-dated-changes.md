# 15. Withdrawals are requests, and changes can be dated

**Status:** accepted

**Context.** Partners need to see where their money is, and to hear of new terms before they apply.

**Decision.** A withdrawal is a request beside the ledger; money moves only when a payout is confirmed. Prices and commission terms get an `effective_from` day instead of a scheduler.

**Consequences.** Cancelling costs nothing. A dated change needs no job to run on the day. Only one dated change per product can wait at a time, so price and terms are always checked together.
