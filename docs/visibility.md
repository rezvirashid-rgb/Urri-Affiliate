# Who sees what

| Information | Partner | Customer | Platform |
|---|---|---|---|
| Supplier, product under our own brand | **Hidden** | **Hidden** | Yes |
| Supplier's brand, product under its original brand | Yes | Yes | Yes |
| Supplier contacts, contract, notes, bank account | No | No | Yes. Account number for finance and admin, logged |
| Purchase cost and the platform's margin | No | No | Yes |
| Partner name | Itself | Yes | Yes |
| Customer name, needs and contact | Own deals | Itself | Yes |
| That a customer is already with another partner or with us | No, only "under review" | No | Yes |
| Selling price | Yes | Yes | Yes |
| Messages between customer, partner and desk | Own customers | Own | Yes |
| Messages between partner and desk | Own, and deals it contributes to | No | Yes |
| Private notes on a deal | Its own team's | No | Its own team's |
| Fraud signs on a lead, holder of an exclusive area | No | No | Yes |
| Payout account number | Last 4 digits of its own | No | Finance and admin, logged |
| A second partner's claim on a customer | Only "under review" | No | Yes |

Suppliers see nothing, because they have no account.

Inside a partner organization, a member sees their own referrals, their team's or all of them, as the owner chooses. A team leader sees their team's. Money is seen by owners, admins and finance. A personal account and an organization never see each other's records, even for the same person.

## Layers of protection

1. **Views without the fields.** The partner and customer views have no column for a hidden supplier, purchase cost or margin.
2. **Separate database roles.** A partner request cannot read another table, even with a coding mistake in the query.
3. **Default deny.** Row-level security returns nothing if someone later grants an outside role access to a table.
4. **Screening of messages.** A message, first question or support reply that would carry a hidden supplier's name between a partner and a customer waits for the desk, also when it arrives by email. The desk edits, delivers or blocks it. Partner messages to the desk are delivered at once, because only the desk reads them.
5. **Text checks on staff input.** A product description or a message to a partner that names the hidden supplier is refused.
6. **Checks on files.** A partner's file for a customer waits for the desk when the supplier is hidden. Only the desk adds sales material, and its text is checked.
7. **The assistant reads as the partner.** It uses the partner's own views, and its draft is checked for the supplier's name before it is shown.
8. **Publishing checklist.** Rebranded files, clean file details, neutral demo address, no links to the supplier.
9. **Marketing words.** Templates and what partners write on posts are checked for the hidden name before they are saved.
10. **Tests.** The API tests search every partner and customer response in a full deal for the supplier's name. The browser tests search every page a partner or visitor can reach by links.

## What this cannot cover

Demo calls, delivery documents, bank statements, app logos and support staff can still reveal a supplier. Supplier agreements and onboarding need to cover them.
