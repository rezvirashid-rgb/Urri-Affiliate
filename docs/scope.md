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

## The 12 modules

| Module in the brief | Built | Not built |
|---|---|---|
| 1 Marketplace | Listings with features, options, volume prices, comparison, filters, featured places, invitations, exclusivity | |
| 2 Partner management | Profiles, directory, teams, one level of invited partners, documents, matching, scorecard | Automatic identity check, mobile number check |
| 3 Partner CRM | Own customers, several contacts with roles, consent, list import, lead score, activities, tasks, reminders | |
| 4 Company deal desk | Answer leads, assign people, private notes, opinions on partners, partner results | |
| 5 Demos | Request, free times, schedule, confirm, reminders, calendar file, attendance, result, rating | Two-way calendar sync |
| 6 Quotes and orders | Options, discounts, approval, versions, acceptance by name, printable quote and invoice, documents | Certified e-signature |
| 7 Commission and payouts | Every commission type in the brief, shares, ledger, statements, tax kept back, limits, requests, chargebacks | Real gateways, automatic bank payouts, bank statement matching |
| 8 Customer portal | Quotes, orders, invoices, onboarding, demos, support, documents, ratings, contact choices, referring others | |
| 9 Communication | Screened messages, notes with mentions, notifications, email texts, webhooks, click to email, call or WhatsApp | Automatic WhatsApp and SMS, video calls |
| 10 Enablement | Sales material with a hidden-name check, courses, tests, certificates, referral pages, QR codes | Video hosting |
| 11 Analytics | Results for all three sides, forecast, renewals, customer health, demand, winning patterns, spreadsheets | Prediction by machine learning |
| 12 Governance | Verification, plans, tax rates, categories, disputes, one appeal, fraud signs, held messages, audit log | |

An AI sales assistant drafts emails, answers and next steps for partners once an API key is set.

## Improvements to the brief

| Problem | Improvement | State |
|---|---|---|
| A listing tied to one company is fragile | The product is separate from the hidden supplier offer behind it, so a supplier can be replaced | Built |
| Names leak through files, links and demos | A checklist must be completed before a platform-branded product is published | Built, relies on staff |
| A coding mistake could expose the company | Partners and customers read from separate database views without supplier fields | Built |
| Relaying every message by hand will not scale | Clean messages pass. Messages with names or contact details are held for review | Built |
| Companies can sell to the customer directly at renewal | Cancellations and unpaid renewals create a check for the desk. Views of customer contacts are logged | Built |
| A quote by email is easy to dispute | The customer accepts with name, role, time, internet address and a fingerprint of the terms | Built |
| Paying early leaves the platform carrying refunds | Money is released after payment, delivery and a refund period | Built |
| A price could sell at a loss | A margin guard blocks it unless finance or an admin gives a reason | Built |
| Two partners register the same customer | Both see "under review". Only the desk sees the conflict | Built |
| Industries sell differently | Four workflow templates share fixed stage types | Built |
| "Lifetime Revenue Rights" can read as an investment | Renamed to revenue entitlement: contractual, not transferable, with clear end conditions | Built |
| Supplier quality is invisible | The desk sees answers, wins, ratings and late deliveries for each company | Built |
| One supplier may fail a deal | The desk can replace the supplier behind a product. Running deals keep their terms | Built, automatic routing is not |

## Deliberate limits

- **Some products cannot be hidden.** Machinery and packaged goods must show the company, because labels and warranties name it.
- **Healthcare, insurance and finance are off** until an admin enables a country with a legal reference.
- **No multi-level commissions.** Contributors to one deal can share its commission. A partner who leads a team receives a part of the same commission, for one level only.
- **No separate fee on partner payouts.** The platform earns from its margin, plans and featured places, so partners receive the commission they were shown.
- **Message screening has limits.** It catches ordinary and lightly disguised names and contact details, not every deliberate trick, spoken words or pictures.
