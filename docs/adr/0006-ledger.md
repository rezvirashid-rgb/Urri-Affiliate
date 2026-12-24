# 6. An append-only, balanced ledger

**Status:** accepted

**Context.** The platform holds money that belongs to others.

**Decision.** Record every movement as a double-entry transaction for each legal entity and currency. The database refuses unbalanced, edited or deleted entries.

**Consequences.** Balances can always be rebuilt and checked. Mistakes are fixed with new entries. It is not a full accounting system and must be exported to one.
