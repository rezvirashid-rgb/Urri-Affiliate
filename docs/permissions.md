# Permissions

| Action | Partner | Coordinator | Finance | Admin |
|---|---|---|---|---|
| Keep suppliers, purchase prices and products; import a spreadsheet | | ✓ | ✓ | ✓ |
| Approve partners and leads; publish products | | ✓ | ✓ | ✓ |
| Export sales and profit | | | ✓ | ✓ |
| Accept a price below the minimum margin | | | ✓ | ✓ |
| Add, check or see a full payout account | Own, last 4 digits | | ✓ | ✓ |
| Approve or suspend accounts | | | | ✓ |
| Register a lead | ✓ | | | |
| Open a direct deal, from an enquiry or for a known customer | | ✓ | ✓ | ✓ |
| Move a deal | If shared or partner-led | ✓ | ✓ | ✓ |
| Confirm a win or a delivery | | ✓ | ✓ | ✓ |
| Write to a customer | Own deals and enquiries | ✓ | ✓ | ✓ |
| Read and join every conversation | | ✓ | ✓ | ✓ |
| See one page per customer | Own customers, without cost and profit | ✓ | ✓ | ✓ |
| Choose an account manager and plan check-ins | | ✓ | ✓ | ✓ |
| Keep own booking hours and time off | | ✓ | ✓ | ✓ |
| Set the brand, add and take down marketing templates | | ✓ | ✓ | ✓ |
| Review held messages, unplaced emails and files | | ✓ | ✓ | ✓ |
| Record payments, refunds, holds and payouts | | | ✓ | ✓ |
| Change rules, allow a regulated country | | | | ✓ |

Coordinator, finance and admin are platform staff. Suppliers have no account. New and suspended accounts can look but not act.

## Inside an account

A partner account is personal (one person) or an organization. One sign-in can hold a personal account and belong to one organization, and switches between them. Money and referrals never mix between the two.

| Partner role | Products | Referrals | Money and statements | Team | Account and payout accounts |
|---|---|---|---|---|---|
| Owner | ✓ | All | ✓ | All, including other owners and admins | ✓ |
| Admin | ✓ | All | ✓ | All except owners | ✓ |
| Team leader | ✓ | Own team | | Sees own team | |
| Team member | ✓ | Own, team or all, as the owner chooses | | | |
| Finance | | | ✓ | | |
| Viewer | | Read, within their scope | | | |

Member shares are set by owners and admins (Team), recorded as paid by owners, admins and finance (Money), and each member sees only their own.

The last owner cannot be removed, demoted or suspended. A suspended member can sign in to nothing in that organization. What a person may see is enforced in the `partner_api` views, not only hidden on screen.

| Customer role | Can do |
|---|---|
| Admin | All: company details and the team as well |
| Member | Ask, save products, accept quotes, pay, get support |

A customer account opens the deals whose contact email equals a **confirmed** email of someone in the account. Until then it shows only what the account did itself. Private links keep working without an account.

An API key has the role of the person who made it and stops when that person is removed.
