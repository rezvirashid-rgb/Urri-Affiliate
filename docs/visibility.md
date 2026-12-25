# Who sees what

| Information | Partner | Company | Customer | Platform |
|---|---|---|---|---|
| Company, platform-branded product | **Hidden** | Itself | **Hidden** | Yes |
| Company, company-branded product | Yes | Itself | Yes | Yes |
| Partner name | Itself | Yes | Yes | Yes |
| Partner contact, platform-branded | Itself | **Hidden** | Hidden | Yes |
| Partner contact, company-branded | Itself | Yes | Hidden | Yes |
| Customer name and needs | Own deals | Own deals | Itself | Yes |
| Customer contact | Own leads | On request, logged | Itself | Yes |
| Selling price | Yes | Only if it set the price | Yes | Yes |
| Net price | No | Its own | No | Yes |
| Platform margin | No | No | No | Yes |
| Private notes on a deal | Its own team's | Its own team's | No | Its own team's |
| Fraud signs on a lead | No | No | No | Yes |
| Who holds an exclusive area | No | No | No | Yes |
| Payout account number | Last 4 digits | Last 4 digits | No | Finance and admin, logged |
| A second partner's claim on a customer | Only "under review" | Not until resolved | No | Yes |

Partner contacts stay hidden from a hidden company because one direct call would reveal it.

## Layers of protection

1. **Views without the fields.** The partner and customer views have no column for a hidden company, net price or margin.
2. **Separate database roles.** A partner request cannot read another table, even with a coding mistake in the query.
3. **Default deny.** Row-level security returns nothing if someone later grants an outside role access to a table.
4. **Message screening.** Company names, emails, phone numbers and links hold a message for the desk. The desk edits, delivers or blocks it.
5. **Text checks on staff input.** A product description or a message to a partner that names the hidden company is refused.
6. **Checks on files and sales material.** A company's material and documents wait for the desk before a partner or customer can open them, when the company is hidden.
7. **The assistant reads as the partner.** It uses the partner's own views, and its draft is checked for the company's name before it is shown.
8. **Publishing checklist.** Rebranded files, clean file details, neutral demo address, no company links.
9. **Tests.** The API tests search every partner and customer response in a full deal for the company's name. The browser tests search every page a partner or visitor can reach by links.

In messages and timelines a hidden company appears as "Product Specialist".

## What this cannot cover

Demo calls, delivery documents, bank statements, app logos and support staff can still reveal a company. Supplier agreements and onboarding need to cover them.
