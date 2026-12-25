# Scope and improvements

## The model

```
Customer ──pays──> PLATFORM ──amount due──> Supplier (private)
                      │
                      └──commission──> Sales partner
```

The platform is always the seller or authorised reseller. The owner adds every product, together with the supplier, the purchase cost, the price and the commission.

| Choice, per product | Options |
|---|---|
| Brand | Own brand (supplier hidden), or the original brand |
| Price | Purchase cost per sale plus the owner's profit. An older form, where the supplier gives a share of the price, still works for existing products |
| Who leads the sale | Shared (default), partner, or the owner's team |

## The 12 modules

| Module in the brief | Built | Not built |
|---|---|---|
| 1 Marketplace | Listings with features, options, volume prices, comparison, filters, featured places, invitations, exclusivity | |
| 2 Partner management | Profiles, directory, teams, one level of invited partners, documents, matching, scorecard | Automatic identity check, mobile number check |
| 3 Partner CRM | Own customers, several contacts with roles, consent, list import, lead score, activities, tasks, reminders | |
| 4 Suppliers and catalogue | Private supplier records with contacts, contracts, purchases and bank account; products in one form with live profit; spreadsheet import | Reading .xlsx files directly |
| 5 Meetings | Team hours, time off, booking of demos, calls, setup sessions and reviews by visitors, customers and partners, moving and cancelling, reminders, calendar file, attendance, result, rating. Asking for a demo with suggested times still works | Two-way calendar sync |
| 6 Quotes and orders | Options, discounts, approval, versions, acceptance by name, printable quote and invoice, documents | Certified e-signature |
| 7 Commission and payouts | Every commission type in the brief, shares, ledger, statements, tax kept back, limits, requests, chargebacks | Real gateways, automatic bank payouts, bank statement matching |
| 8 Customer portal | Account with a team and saved products, or a private link without one. Questions, quotes, orders, asking to change or cancel, invoices, onboarding, demos, support, documents, ratings, contact choices, referring others | |
| 9 Communication | One inbox each for customers, partners and the desk, answers by email, screened messages, notes with mentions, notifications, email texts, webhooks, click to email, call or WhatsApp | A real receiving mail service, attachments by email, automatic WhatsApp and SMS, video calls |
| 10 Enablement | Searchable library, sales material with a hidden-name check, courses, tests, certificates, referral pages, QR codes, branded and co-branded posts and flyers with results per campaign | Video hosting |
| 11 Analytics | Results for the owner and partners, forecast, renewals, customer health, demand, winning patterns, spreadsheets | Prediction by machine learning |
| 12 Governance | Verification, plans, tax rates, categories, disputes, one appeal, fraud signs, held messages, audit log | |
| 13 Account management | One page per customer for the desk, and one for partners without cost or profit; account manager, planned check-ins with an invitation to book, change and cancel requests, health | Charging part of a month after a change |

An AI sales assistant drafts emails, answers and next steps for partners once an API key is set.

## Improvements to the brief

| Problem | Improvement | State |
|---|---|---|
| A product tied to one supplier is fragile | The product is separate from the private purchase price behind it, so a supplier can be replaced | Built |
| Names leak through files, links and demos | A checklist must be completed before a platform-branded product is published | Built, relies on staff |
| A coding mistake could expose the supplier | Partners and customers read from separate database views without supplier fields | Built |
| Relaying every message by hand will not scale | Customer and partner write to each other directly. Only a text that names a hidden supplier waits. The same text from the desk is refused | Built |
| A customer may be approached directly at renewal | Cancellations and unpaid renewals create a check for the desk | Built |
| A quote by email is easy to dispute | The customer accepts with name, role, time, internet address and a fingerprint of the terms | Built |
| Paying early leaves the platform carrying refunds | Money is released after payment, delivery and a refund period | Built |
| A price could sell at a loss | A margin guard blocks it unless finance or an admin gives a reason | Built |
| A stranger could register with a customer's address | Orders appear only after the address is confirmed from inside the same account. A new password by email ends every other session | Built |
| A customer who came through a partner returns alone | The link is remembered for 90 days, and the account stays with that partner | Built |
| Anyone can write an email in someone else's name | It is posted only if the sender's domain is proven and the sender belongs to the conversation. Otherwise it waits for the desk | Built |
| Two people take the same time | One booking at a time, and a database rule that refuses overlapping meetings of one person | Built |
| A link to a meeting is forwarded | It opens one meeting, shows no names or notes, and can only move or cancel it | Accepted |
| Two partners register the same customer | Both see "under review". Only the desk sees the conflict | Built |
| Industries sell differently | Four workflow templates share fixed stage types | Built |
| "Lifetime Revenue Rights" can read as an investment | Renamed to revenue entitlement: contractual, not transferable, with clear end conditions | Built |
| Supplier quality is invisible | The desk sees wins, ratings and late deliveries for each supplier | Built |
| One supplier may fail a deal | The desk can replace the supplier behind a product. Running deals keep their terms | Built, automatic routing is not |

## Partner platform, phase 1

Built: personal and organization accounts with six roles and teams; two-step sign-in, devices and history; product codes, availability, favourites, comparison and filters; campaigns with end notices; links and codes per member with a permanent attribution record; several payout accounts and trackable withdrawals; notice settings; dated price and terms changes; delivery steps and confirmation status.

Not built, because each needs an outside provider: codes by SMS and sign-in with Google.

## Partner platform, phase 2

Built: member shares, levels, leader incentive and member payments; departments, branches, custom roles, lead handover and bulk invitations; joining campaigns, campaign rates and targets, new versions of sales material; reports for any dates with comparisons, reconciliation, monthly targets and Excel; ticket attachments, stages, reopening and escalation; organization contacts, document dates, turning a personal account into an organization, uploading referrals, account export and announcements; six roles for the platform's own team.

Limits: an upload takes CSV or pasted cells, not an Excel file; a report becomes a PDF through the browser's print button.

## Partner platform, phase 3

Built: fraud checks (flagged referrals, unusual traffic, failed codes, related accounts) and cases that pause payouts; a referral kept across devices by confirmed email; incentives inside an organization; moving a member to another organization; tracking outage notices; Bangla for menus, page titles and the partner home page.

Limits: money already paid out is recovered by hand; related accounts are matched by bank account, phone and website, not by device; most page text is still English, and the Bangla wording needs a check by a native speaker.

Not built, because each needs an outside provider: codes by SMS and sign-in with Google. Later: supplier connections and deeper results.

## Deliberate limits

- **Some products cannot be hidden.** Machinery and packaged goods must show the original brand, because labels and warranties name it.
- **Healthcare, insurance and finance are off** until an admin enables a country with a legal reference.
- **No multi-level commissions.** Contributors to one deal can share its commission. A partner who leads a team receives a part of the same commission, for one level only.
- **No separate fee on partner payouts.** The platform earns from its margin, plans and featured places, so partners receive the commission they were shown.
- **Message screening has limits.** It catches ordinary and lightly disguised names and contact details, not every deliberate trick, spoken words or pictures.
