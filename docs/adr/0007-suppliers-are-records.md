# 7. Suppliers are private records, not users

**Status:** accepted. Replaces the supplier side of [ADR 3](0003-views-per-audience.md).

**Context.** The platform began as a marketplace where companies listed products. The owner now sells their own catalogue, partly bought from others, and needs to know from whom and for how much.

**Decision.** Suppliers no longer sign in. The desk keeps their details and does what they used to do: answer leads, run demos, confirm delivery. A supplier stays an organization of kind `supplier` without members, and its cost stays a dated `supplier_offers` row, so old orders, amounts owed and ledger entries keep working unchanged. The supplier views, database role and account roles are removed by migration 006.

**Consequences.** One audience fewer can leak. A new purchase cost is a new row, never an edit, so past profit does not change. Every product needs a supplier and a cost above zero.
