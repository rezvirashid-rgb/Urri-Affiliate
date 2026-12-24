# Money and commission

## One payment, divided

A customer pays $1,000 before tax:

| | Company | Partner | Platform, before gateway fees |
|---|---|---|---|
| Net price $750, partner earns 10% | $750 | $100 | $150 |
| Company sets the price and gives 25%, partner earns 15% | $750 | $150 | $100 |

Tax is set aside first. Commission is calculated on money received, without tax. The platform's margin is what remains, so the parts always add up. Gateway fees are recorded as a separate cost.

## Margin guard

`price − company − highest possible commission − gateway allowance ≥ minimum margin`

The check runs when a product, price, commission or supplier changes. Only finance or an admin can go below it, with a recorded reason.

## Commission terms

- Percentage, fixed amount or tiers, and combinations of them. The desk screen offers percentage and fixed; tiers are set through the API.
- Paid on: first sale, later payments, yearly renewals, upsells, cross-sells.
- Optional limit on the number of payments, and optional maximum amount.
- No limit means the partner earns for as long as the customer pays.

**Terms are fixed when the lead is registered**, so a change between introduction and sale cannot reduce what the partner expected. At the win, the terms and the split between partners are copied to an entitlement that cannot change. Replacing the supplier does not affect it. The company's amount is fixed on each invoice.

## Status of an amount owed

```mermaid
stateDiagram-v2
  [*] --> pending: customer pays
  pending --> approved: delivery confirmed
  approved --> payable: refund period ends
  payable --> processing: put in a payout
  processing --> paid: bank transfer confirmed
  processing --> payable: transfer failed
  paid --> clawed_back: refunded after payout
  pending --> reversed: refunded
  approved --> reversed: refunded
  payable --> reversed: refunded
```

Any amount before `processing` can be put on hold or marked disputed, then resumed.

## Refunds

A refund takes back each share in proportion. Before payout, it reduces the amount owed. After payout, it becomes a debt that comes off the next payout to the company and the partner.

## Legal entities

The customer's country and the product's currency choose the entity. Bangladesh customers buy in BDT from the Bangladesh entity. All others buy from the foreign entity. Each entity pays its own companies and partners, so no money moves between entities.

## Ledger accounts

`cash`, `tax_payable`, `customer_credit`, `supplier_held`, `supplier_released`, `partner_held`, `partner_released`, `platform_margin`, `gateway_fees`. A second payment for the same invoice goes to `customer_credit` and creates a task.
