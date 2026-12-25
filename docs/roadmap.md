# Roadmap and open decisions

A release starts only when the previous gate is met.

| Release | Scope | Gate to move on |
|---|---|---|
| **Software** (built) | All 12 modules with test payments and manual bank transfers | All automated checks pass |
| **Private pilot** | Hosting, backups and monitoring, real gateways for both entities, identity checks, mail server, two-step sign-in, signed agreements | One full collect-and-pay cycle in each entity with no unexplained difference |
| **Open platform** | Automatic payouts, bank statement matching, WhatsApp, SMS and calendar connections | Partners win deals from products they found on the platform |
| **Scale** | Regulated categories, automatic supplier routing, separate installations for other companies | Legal and commercial review for each |

**Main measure:** revenue collected through partners.
**Guardrails:** margin after refunds, company response time, payouts on time, identity leaks (target zero), renewals lost.

## Decisions for the owner

| Decision | In the build now |
|---|---|
| Minimum margin | 5%, a placeholder |
| Gateway fee allowance | 3%, a placeholder |
| Refund period | 30 days |
| Plan prices | Companies free or $99 a month, partners free or $29 a month, placeholders |
| Second person confirms each payout | Off. Turn it on in Administration before using real money |
| Platform name | "Referral Program", a placeholder |

## Professional advice before real money

- Whether the seller or reseller structure, collection or payouts need a licence in each country.
- Bangladesh foreign-exchange rules on paying overseas companies and partners, and rules on holding customer payments.
- VAT or sales tax, tax withheld from partners, and whether revenue is recorded gross or net. Tax rates are kept per country and typed in by staff.
- The partner agreement in the demo data is a draft, and the supplier agreement does not exist yet. It needs white-label permission, warranty, refund liability and a ban on going direct.
- Privacy rules for customer details, including how long to keep them, and sending facts to an AI provider.
- Whether acceptance by typed name is enough for each contract, or a certified signature is needed.

## Main business risk

The platform is the seller, so it answers to the customer if a hidden company fails. Supplier vetting, delayed release of money and a way to replace the supplier limit this.
