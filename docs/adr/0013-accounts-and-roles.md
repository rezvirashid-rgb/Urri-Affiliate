# 13. Personal and organization accounts on one engine

**Status:** accepted

**Context.** A person can refer in their own name and also work inside an organization, and the two must not mix.

**Decision.** A personal account is a partner organization with `account_type = 'individual'`. A sign-in holds at most one personal account and one organization, and each session works in one. Members have one of six roles and at most one team. What they see is enforced in the views.

**Consequences.** Leads, deals, ledger and payouts are reused unchanged. Belonging to two organizations would need a new decision. The platform pays the organization; what it pays members is outside the ledger until settlements are built.
