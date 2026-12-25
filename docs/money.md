# Money and commission

## One payment, divided

A customer pays $1,000 before tax:

| | Supplier | Partner | Platform, before gateway fees |
|---|---|---|---|
| Purchase cost $750, partner earns 10% | $750 | $100 | $150 |
| Supplier gives 25% of the price, partner earns 15% (existing products only) | $750 | $150 | $100 |

Tax is set aside first. Commission is calculated on money received, without tax. The platform's margin is what remains, so the parts always add up. Gateway fees are recorded as a separate cost.

## Sales and profit report

`/desk/sales` has one line for each customer payment: customer, partner, supplier, price before tax, refund, supplier cost, commission, payment fee and profit, and what is still owed. It can be filtered and added up by partner, customer, product or supplier, and exported.

- Every amount is summed from the ledger. The tests compare the report with the books after each money scenario.
- A refund is taken off the sale it belongs to, even when it happened in a later month.
- Step payments and partner plan fees belong to no sale, so they are listed on their own.
- Partners see how each of their earnings was calculated. They never see the supplier, the cost or the profit.

## Margin guard

`price − purchase cost − highest possible commission − gateway allowance ≥ minimum margin`

The check runs when a product, price, purchase cost, commission or supplier changes. The product form shows the same calculation while someone types. Only finance or an admin can go below it, with a recorded reason.

## Commission terms

- Percentage, fixed amount or tiers, and combinations of them. The desk screen offers percentage and fixed; tiers are set through the API.
- Paid on: first sale, later payments, yearly renewals, upsells, cross-sells, or a fixed amount when a deal reaches a step.
- A partner's team leader can receive an agreed part of the same commission, for one level only. The customer and the supplier pay nothing extra.
- Optional limit on the number of payments, and optional maximum amount.
- No limit means the partner earns for as long as the customer pays.

**Terms are fixed when the lead is registered**, so a change between introduction and sale cannot reduce what the partner expected. At the win, the terms and the split between partners are copied to an entitlement that cannot change. Replacing the supplier does not affect it. The supplier's amount is fixed on each invoice.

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

## Withdrawals

A partner withdraws the whole ready balance of one currency, to the default payout account or another confirmed one, once it reaches the smallest amount for that currency. `requested → processing → completed | failed`, or `cancelled` before it is put in a payout. Asking moves no money, so cancelling books nothing. A failed transfer returns the amount to the ready balance, and an account refused twice running is blocked.

## Dated changes and cancellations

A new price or new commission terms can start on a later day. Partners who sell the product are told when it is saved. Referrals already registered keep their terms. Only one of the two can be waiting at a time.

Cancelling an order drops invoices for the time to come. Invoices already due stay owed.

## Before money leaves

A payout is created only when all of these are true:

- The receiver has a payout account that the desk has confirmed.
- The amount reaches the smallest payout for its currency.
- The receiver wants automatic payouts, or has asked for one.

Tax to keep back is a percentage per account. It is booked to `tax_payable` when the payout is confirmed and shown on the statement. Monthly plan fees come off the next payout and count as platform margin. An admin can require a second person to confirm each payout.

## Quotes

`list price × quantity − volume or agreed discount + options + tax`

A quote waits for the desk when the discount is above the product's limit, the margin is too small, the price is on request, the country has no tax rate, or the text needs a check. Only finance or an admin can approve one below the minimum margin, with a reason. The accepted quote creates the order and the first invoice from the same numbers.

## Refunds

A refund takes back each share in proportion. Before payout, it reduces the amount owed. After payout, it becomes a debt that comes off the next payout to the supplier and the partner. A chargeback works the same way, and its bank fee is recorded as a cost.

## Legal entities

The customer's country and the product's currency choose the entity. Bangladesh customers buy in BDT from the Bangladesh entity. All others buy from the foreign entity. Each entity pays its own suppliers and partners, so no money moves between entities.

## Ledger accounts

`cash`, `tax_payable`, `customer_credit`, `supplier_held`, `supplier_released`, `partner_held`, `partner_released`, `platform_margin`, `gateway_fees`. A second payment for the same invoice goes to `customer_credit` and creates a task.

## Member shares

An organization may pass part of its commission to its own people. This is a second record that does not touch the ledger above. See [decision 16](adr/0016-member-shares.md).

## Campaign rates

A campaign may set a percentage for referrals made inside its dates. The campaign and its rate are fixed on the referral when it is made, so later changes do not touch it. It replaces a lower percentage in the product's terms and never lowers one; tiered and fixed parts are unchanged. Of several campaigns, the highest rate wins. The margin check counts it, both when the campaign is saved and when a price or terms change.

## Cases under review

While a fraud case is open, the partner is left out of payout batches and cannot ask for a withdrawal. Commission is still recorded. Closing the case releases it. Amounts found to be abusive are put on hold one by one; money already paid is recovered by hand.
