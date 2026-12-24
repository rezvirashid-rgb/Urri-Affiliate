# Data model

All tables are in the `core` schema. See `packages/db/migrations/001_tables.sql`.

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
  commission_policies ||--o{ leads : "terms fixed at registration"
  leads ||--o| opportunities : becomes
  opportunities ||--o{ opportunity_shares : "is shared by"
  opportunities ||--o{ messages : has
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

`payables` holds both what a company is owed and what a partner is owed. `domain_events`, `tasks` and `settings` apply across the system.

## Rules the database enforces

1. The application cannot change or delete ledger entries, events, price versions, commission policies or agreements. Corrections are new rows.
2. Every ledger transaction adds up to zero when it commits. Each belongs to one legal entity and one currency.
3. A provider's payment reference can be stored once.
4. Partner, company and customer roles have no access to `core` tables.
5. Money is a whole number of minor units with a currency. Nothing is converted between currencies.
