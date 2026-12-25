# Workflows

## From product to payout

```mermaid
sequenceDiagram
  participant D as Platform desk
  participant P as Partner
  participant U as Customer
  D->>D: Add supplier and product with cost, price and commission, publish
  P->>D: Apply to sell, accept agreement
  D->>P: Approve
  U->>P: Ask through the partner's referral page
  P->>U: Write to each other, in the platform or by email
  P->>D: Register lead with the customer's consent
  D->>P: Accept, deal opens
  D->>P: Read and join, or write to the partner alone
  P->>D: Ask for a demo
  D->>P: Set the time and the link
  P->>D: Prepare a quote
  D->>U: Send the quote in the platform's name
  U->>D: Accept, order and invoice are created
  U->>D: Pay
  D->>D: Confirm delivery, pay the supplier
  D->>P: Pay the commission
  U->>D: Rate, ask for help, renew
```

## Sales steps

Each product uses one template. Every step has a fixed type, so reports work across industries.

| Template | Steps before won or lost |
|---|---|
| Subscription | Contact established, qualified, demo completed, proposal sent, negotiation |
| Project or service | Contact established, scope agreed, proposal sent, negotiation |
| Physical goods | Enquiry received, specification confirmed, quoted |
| Simple referral | Introduced |

Some steps need facts first. "Demo completed" needs a date and an outcome. A win needs an accepted quote or the desk, because it creates the order. An admin can add more sales processes.

## Leads

`submitted → information requested → accepted | rejected | expired`

- The same website, registration number or email is a conflict. A similar name in the same country also goes to manual review.
- Protection lasts 90 days from the last activity, and 180 days at most. When it ends, an open deal closes and others can register the customer.

## Joining and withdrawing

1. A person chooses a personal or an organization account, fills it in step by step and accepts the terms. A half-finished form stays on their device.
2. The desk checks the account and documents, then approves or refuses with a reason.
3. An owner or admin invites people by email, with a validity period. Someone who already has a personal account accepts with their password, or declines.
4. After payment, delivery and the refund period, money is ready. The partner withdraws it, or it joins the next payout run. The desk sends the transfer and records the bank reference.

## Time limits

| Task | Limit | If missed |
|---|---|---|
| Desk resolves a possible duplicate | 2 days | Shown as overdue |
| Desk confirms delivery | 14 days after payment | Shown as overdue |
| Partner contacts a quiet deal | 3 days | Reminder |
| Someone answers a support request | Depends on its priority | Goes to the desk |
| Talk to a customer before a yearly renewal | 30 days before | Task for the partner |
| Customer pays a renewal | Due date | Desk checks for direct selling |
