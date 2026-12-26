# 16. Member shares are a second, separate record

Date: 2026-12-25

## Decision

- The platform pays an organization. The organization pays its members. The two are never one transaction, and member shares never appear in the platform's ledger.
- A database trigger writes the share beside each commission, so no way of creating a commission can miss it. A refund takes back the same part with new rows. Nothing is edited.
- A rule is a percentage, a fixed amount for each commission, or a percentage that rises in levels. Levels count deals won, or commission brought in, earlier in the calendar month in which the referral was made, so a referral's level never changes afterwards.
- A team leader's incentive comes out of what the organization keeps. Odd cents stay with the organization.
- A rule starts today or later and needs a second owner or admin. With none, the proposer confirms with their password.
- Whether someone who has left keeps earning on open referrals is set in advance. Shares already recorded stay owed.
- Payments to members are recorded, not made, by the platform. No more than the released, unpaid amount can be recorded.

## Consequence

A member who leaves and has no other account can no longer sign in to see what is owed. The organization still sees it until it is recorded as paid.
