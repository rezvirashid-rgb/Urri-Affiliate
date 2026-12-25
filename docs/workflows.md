# Workflows

## From offer to payout

```mermaid
sequenceDiagram
  participant C as Company
  participant D as Platform desk
  participant P as Partner
  participant U as Customer
  C->>D: Submit offer
  D->>D: Approve, set brand, price and commission, publish
  P->>D: Apply to sell, accept agreement
  D->>P: Approve
  U->>P: Ask through the partner's referral page
  P->>D: Register lead with the customer's consent
  D->>C: Ask if they can serve it
  C->>D: Yes
  D->>P: Accept, deal opens
  C->>P: Messages, screened by the platform
  P->>C: Ask for a demo
  C->>D: Set the time, platform adds the link
  P->>D: Prepare a quote
  D->>U: Send the quote in the platform's name
  U->>D: Accept, order and invoice are created
  U->>D: Pay
  C->>D: Confirm delivery
  D->>C: Pay the company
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
- The company does not see a lead in conflict until the desk clears it.
- Protection lasts 90 days from the last activity, and 180 days at most. When it ends, an open deal closes and others can register the customer.

## Time limits

| Task | Limit | If missed |
|---|---|---|
| Company answers a lead | 3 working days, using its local weekend | Goes to the desk |
| Desk resolves a possible duplicate | 2 days | Shown as overdue |
| Company confirms delivery | 14 days after payment | Goes to the desk |
| Partner contacts a quiet deal | 3 days | Reminder |
| Someone answers a support request | Depends on its priority | Goes to the desk |
| Talk to a customer before a yearly renewal | 30 days before | Task for the partner |
| Customer pays a renewal | Due date | Desk checks for direct selling |
