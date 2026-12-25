# 8. Customer accounts match by confirmed email, and direct sales use a house partner

**Status:** accepted.

**Context.** Customers could only use a private link, and every deal needed a partner. The owner wants customers to register, and to sell to some of them without a partner.

**Decision.** A customer account is an organization of kind `customer`, so sessions, teams and password reset are shared with partners. It opens a deal only when a confirmed email of a member equals the contact email of that deal. Confirming requires being signed in to the account, so nobody can prepare an account with another person's address and wait for its owner to click. The same pages and routes serve the account and the private link.

A direct sale belongs to one fixed partner record, "Direct sales", which has no members. Its commission is always zero, its leads do not expire, its notifications go to the desk, and it is left out of every partner list and payout. Quotes, orders, money and reports work unchanged.

**Consequences.** Deals keep a partner in every row, so no query needs a special case for "none". New partner lists must exclude the house record; a test checks the existing ones. An email address belongs to one login, so a partner needs another address to register as a customer.
