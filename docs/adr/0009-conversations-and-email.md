# 9. Conversations are separate from deals, and email is trusted only with proof

**Status:** accepted.

**Context.** Messages belonged to a deal and only partner and desk could write them. The owner wants customers and partners to talk in the platform, before and after a deal starts, and customers to be able to simply write an email.

**Decision.** A conversation is its own record and may later belong to a deal. Its kind says who reads it. `customer` is shared by customer, partner and desk. `team` stays between partner and desk. The kind never changes, so an internal message can not become visible later. All older deal messages became `team`.

The desk can read and join every conversation, and the pages and emails say so.

The answer address holds a random key. The key only finds the conversation. The sender must also be proven by the mail server and belong to the conversation, because addresses get forwarded and a "From" line can be written by anyone.

**Consequences.** Emails from people whose domain proves nothing wait for the desk, which costs some manual work. A customer who asked not to be emailed still gets answers to what they wrote themselves. Partner messages to customers are only stopped for a hidden supplier's name, so contact details may be exchanged.
