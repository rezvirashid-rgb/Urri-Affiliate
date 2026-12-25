# 12. A customer asks to change or cancel, and the team decides

**Status:** accepted.

**Context.** After a sale the owner wants one place per customer, someone responsible, and regular contact. Customers want to add, change or stop without searching for the right person. Changing an order at once would also change invoices, supplier cost and commission.

**Decision.** `/desk/customers/[id]` reads deals, orders, money, meetings, conversations and requests. It stores only two new things: the account manager and the rhythm of check-ins. The money comes from the sales report, so both always agree.

A partner gets the same page for customers they won. It is built from the partner's own views, and its health looks only at what that partner sold.

"Change or cancel" opens a support request about one order. A wish to cancel is urgent, goes to the account manager and marks the customer as at risk. The order changes only when the desk does it.

On the day of a planned check-in the customer gets an email with a link to pick a time, and the account manager gets a task. Booking a review closes the task.

**Consequences.** A cancellation needs a person, normally within one working day. The next check-in is counted from the day of the last invitation, not from the meeting. The customer and the partner see the account manager's name.
