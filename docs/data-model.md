# Data model

All tables are in the `core` schema. See `packages/db/migrations/001_tables.sql` and `004_modules.sql`.

## Catalogue

```mermaid
erDiagram
  organizations ||--o{ memberships : has
  users ||--o{ memberships : has
  organizations ||--o{ supplier_offers : "supplies (hidden)"
  products ||--o{ product_sources : "is supplied through"
  supplier_offers ||--o{ product_sources : backs
  products ||--o{ price_versions : has
  products ||--o{ commission_policies : has
  products ||--o{ partnerships : "is sold by"
  organizations ||--o{ partnerships : "applies as partner"
  categories ||--o{ products : groups
```

## Deals and money

```mermaid
erDiagram
  customers ||--o{ leads : "is identified in"
  users ||--o{ customers : "looks after"
  commission_policies ||--o{ leads : "terms fixed at registration"
  leads ||--o| opportunities : becomes
  opportunities ||--o{ opportunity_shares : "is shared by"
  conversations ||--o{ messages : has
  opportunities |o--o{ conversations : "has one with the customer, one with the team"
  opportunities ||--o{ activities : has
  opportunities ||--o| entitlements : "earns when won"
  entitlements ||--o{ entitlement_shares : "fixed split"
  opportunities ||--o{ orders : creates
  legal_entities ||--o{ orders : sells
  orders ||--o{ invoices : bills
  invoices ||--o{ payments : "is paid by"
  payments ||--o{ refunds : "is reduced by"
  invoices ||--o{ payables : "is divided into"
  payouts ||--o{ payables : settles
  ledger_transactions ||--|{ ledger_entries : contains
```

## From first contact to happy customer

```mermaid
erDiagram
  prospects ||--o{ prospect_contacts : has
  referral_links ||--o{ enquiries : brings
  enquiries |o--o| prospects : "becomes"
  enquiries |o--o| conversations : starts
  prospects |o--o{ leads : "is registered as"
  products ||--o{ product_options : offers
  products ||--o{ content_items : "is explained by"
  products ||--o{ courses : "is taught in"
  courses ||--o{ course_results : gives
  opportunities |o--o{ demos : has
  enquiries |o--o{ demos : "is booked as"
  organizations ||--o| brand_kits : "looks like"
  design_templates ||--o{ designs : "is used for"
  referral_links ||--o| designs : measures
  users ||--o| staff_calendars : keeps
  staff_calendars ||--o{ staff_hours : "is open in"
  users ||--o{ time_off : takes
  users |o--o{ demos : holds
  opportunities ||--o{ quotes : "has versions of"
  quotes |o--o| orders : "becomes when accepted"
  orders ||--o{ onboarding_steps : needs
  customers ||--o{ customer_links : "opens the portal with"
  organizations ||--o{ saved_products : "keeps, as a customer"
  customers ||--o{ ratings : gives
  customers ||--o{ consents : decides
  tickets ||--o{ ticket_messages : contains
```

A conversation of kind `customer` is read by the customer, their partner and the desk. One of kind `team` is read by the partner and the desk only. `inbound_emails` keeps every arriving email and what became of it.

`demos` holds every meeting: demo, call, setup session and review. The table kept its first name. A meeting without a deal moves into the deal when one opens. `busy` is filled by the database for planned meetings and carries the rule that one person has one meeting at a time.

A customer account is an organization of kind `customer`. It is not tied to one `customers` row: confirmed email addresses decide which deals it opens.

`payables` holds both what a supplier is owed and what a partner is owed. `domain_events`, `tasks`, `notifications`, `outbox`, `files` and `settings` apply across the system.

## Accounts, referrals and notices

```mermaid
erDiagram
  organizations ||--o{ teams : has
  teams |o--o{ memberships : groups
  organizations ||--o{ referral_codes : "has, one per member"
  products ||--o{ campaigns : has
  users ||--o{ favourites : keeps
  leads ||--|{ attributions : "is recorded by"
  organizations ||--o{ payout_requests : withdraws
  payout_requests |o--o| payouts : "becomes"
  users ||--o{ notification_prefs : chooses
  users ||--o{ sign_ins : has
```

`memberships` carries the role, status and team. `organizations.account_type` says whether a partner is a person or an organization. Price and commission versions carry `effective_from`; the `current_` views take the latest version whose day has come.

Campaigns add `campaign_joins` and `campaign_targets`, and a referral keeps its `campaign_id` and rate. Tickets keep their attachments in `files`. Organizations add `org_contacts`, `conversion_requests`, document dates on `files`, and `announcements`. Reports read `partner_api.performance` and `partner_api.link_days`; people keep `personal_targets`.

Fraud checks add `bad_codes`, `fraud_cases` and `fraud_notes`. Team growth adds `incentives`, `transfer_requests` and `incidents`.

## Rules the database enforces

1. The application cannot change or delete ledger entries, events, price versions, commission policies or agreements. Corrections are new rows.
2. Every ledger transaction adds up to zero when it commits. Each belongs to one legal entity and one currency.
3. A provider's payment reference can be stored once.
4. Partner and customer roles have no access to `core` tables.
5. An accepted quote always has a name, a time, a fingerprint and a tax rate.
6. An account may have several confirmed payout accounts and at most one default. A supplier's newly confirmed account replaces the old one.
8. An attribution record cannot be changed or deleted. A correction is a new row with a reason.
9. One open withdrawal per account and currency.
7. Money is a whole number of minor units with a currency. Nothing is converted between currencies.
