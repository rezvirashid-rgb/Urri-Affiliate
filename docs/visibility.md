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
| A second partner's claim on a customer | Only "under review" | Not until resolved | No | Yes |

Partner contacts stay hidden from a hidden company because one direct call would reveal it.

## Layers of protection

1. **Views without the fields.** The partner and customer views have no column for a hidden company, net price or margin.
2. **Separate database roles.** A partner request cannot read another table, even with a coding mistake in the query.
3. **Default deny.** Row-level security returns nothing if someone later grants an outside role access to a table.
4. **Message screening.** Company names, emails, phone numbers and links hold a message for the desk. The desk edits, delivers or blocks it.
5. **Text checks on staff input.** A product description or a message to a partner that names the hidden company is refused.
6. **Publishing checklist.** Rebranded files, clean file details, neutral demo address, no company links.
7. **Tests.** The API and browser tests search every partner and customer response in a full deal for the company's name.

In messages and timelines a hidden company appears as "Product Specialist".

## What this cannot cover

Demo calls, delivery documents, bank statements, app logos and support staff can still reveal a company. Supplier agreements and onboarding need to cover them.
