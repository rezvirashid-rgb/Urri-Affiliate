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

Operations manager (coordinator), finance and super admin (admin) are platform staff. Suppliers have no account. New and suspended accounts can look but not act.

Three specialist staff roles can read what the team reads and change only their own area:

| Specialist | May change |
|---|---|
| Supplier relationship manager | Suppliers, their files and offers, purchase costs, the product spreadsheet import |
| Product manager | Products, prices and commission, campaigns, sales material, training, categories, marketing templates |
| Compliance manager | Account approval, suspension and verification, partner applications, organization requests, fraud cases, support and disputes, held messages and files, lead conflicts and decisions |

Money actions and supplier payout accounts stay with finance and the super admin. All specialists handle to-dos and messages. The areas are listed in `packages/domain/src/permissions.ts` and enforced by the API.

## Protecting money and accounts

| Rule | Setting, on by default |
|---|---|
| The platform team and anyone who handles money must use two-step sign-in | `require_two_step` |
| Commission terms, campaign rates, refunds from a set amount and payout accounts need a second person | `second_person`, `large_refund` |

The second person for a change is a Super admin or Finance, never the one who asked. With only one person on the team nothing held can be approved, so add a second before going live. A Super admin can reset someone's two-step sign-in, with a reason. It is recorded, they are told by email and signed out everywhere.

Contact details of unsuccessful referrals can be removed after a set number of years (`retention_years`, off by default). Sales, money and the record of who referred whom stay.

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

An owner can also make custom roles from the list of permissions, and add or remove single permissions for one person. A removal wins over a grant, and an owner is never restricted. Seeing money, withdrawing or recording payments, and approving share rules are separate permissions. Nobody other than an owner or admin can hand out more than they may do themselves.

Units (departments, branches, teams) can sit inside one another. A team leader sees their unit and everything inside it. A unit can be limited to chosen products; the nearest list above a person applies. Handing a lead to a colleague changes who looks after it, never who registered it.

Member shares are set by owners and admins (Team), recorded as paid by owners, admins and finance (Pay), and each member sees only their own.

Owners and admins set incentives; each other member sees only their own progress. A member moves to another organization only when that organization's owner or admin accepts and the platform's super admin approves. Money still owed to them blocks the move.

The last owner cannot be removed, demoted or suspended. A suspended member can sign in to nothing in that organization. What a person may see is enforced in the `partner_api` views, not only hidden on screen.

| Customer role | Can do |
|---|---|
| Admin | All: company details and the team as well |
| Member | Ask, save products, accept quotes, pay, get support |

A customer account opens the deals whose contact email equals a **confirmed** email of someone in the account. Until then it shows only what the account did itself. Private links keep working without an account.

An API key has the role of the person who made it and stops when that person is removed.
