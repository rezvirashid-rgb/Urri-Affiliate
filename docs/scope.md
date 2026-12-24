# Scope and improvements

## The model

```
Customer ──pays──> PLATFORM ──amount due──> Company
                      │
                      └──commission──> Sales partner
```

The platform is always the seller or authorised reseller. Only the displayed brand changes.

| Choice, per product | Options |
|---|---|
| Brand | Platform name (company hidden), or company brand |
| Price | Net price plus platform margin, or company sets the price and a total commission |
| Who leads the sale | Shared (default), partner, or company |

## How the 12 modules map

| Module in the brief | Where it lives | Release |
|---|---|---|
| 1 Marketplace | Catalogue | R0 |
| 2 Partner management | Identity, partnerships | R0 |
| 3 Partner CRM, 4 Company deal desk | Leads, pipeline | R0 |
| 5 Demos | A pipeline stage that needs a date and outcome now; booking later | R0 basic, R1 |
| 6 Proposals and contracts | Orders | R2 |
| 7 Commission and earnings | Billing | R0 test money, R1 real money |
| 8 Customer portal | Order and payment page now; full portal later | R0 basic, R3 |
| 9 Communication | Messages through the platform now; email, WhatsApp and calls later | R0 basic, R1 to R3 |
| 10 Enablement and training | Catalogue | R1 |
| 11 Analytics | Read from the event log | R0 counts, R2 |
| 12 Governance | Approvals, rules, audit log | R0 basic, R2 disputes |

## Improvements to the brief

| Problem | Improvement | State |
|---|---|---|
| A listing tied to one company is fragile | The product is separate from the hidden supplier offer behind it, so a supplier can be replaced | Built |
| Names leak through files, links and demos | A checklist must be completed before a platform-branded product is published | Built, relies on staff |
| A coding mistake could expose the company | Partners and customers read from separate database views without supplier fields | Built |
| Relaying every message by hand will not scale | Clean messages pass. Messages with names or contact details are held for review | Built |
| Companies can sell to the customer directly at renewal | Cancellations and unpaid renewals create a check for the desk. Views of customer contacts are logged | Built |
| Paying early leaves the platform carrying refunds | Money is released after payment, delivery and a refund period | Built |
| A price could sell at a loss | A margin guard blocks it unless finance or an admin gives a reason | Built |
| Two partners register the same customer | Both see "under review". Only the desk sees the conflict | Built |
| Industries sell differently | Four workflow templates share fixed stage types | Built |
| "Lifetime Revenue Rights" can read as an investment | Renamed to revenue entitlement: contractual, not transferable, with clear end conditions | Built |
| Supplier quality is invisible | Supplier scorecard | R1 |
| One supplier may fail a deal | Backup suppliers and routing | R2 |

## Deliberate limits

- **Some products cannot be hidden.** Machinery and packaged goods must show the company, because labels and warranties name it.
- **Healthcare, insurance and finance are off** until an admin enables a country with a legal reference.
- **No multi-level commissions.** Contributors to one deal can share its commission. Earning from recruits is not supported.
- **Message screening has limits.** It catches ordinary and lightly disguised names and contact details, not every deliberate trick, spoken words or pictures.
