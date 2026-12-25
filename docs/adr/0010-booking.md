# 10. Bookings use the team's own hours, and every meeting is one record

**Status:** accepted.

**Context.** A demo needed a deal and a round of messages about times. The owner wants customers and partners to book demos, calls, setup sessions and reviews themselves, without an outside calendar for now.

**Decision.** Each person in the team sets weekly hours, time off and a time zone. People see free times only, never whose they are. The system chooses the person.

The `demos` table now holds every kind of meeting, with or without a deal. A second table would have split reminders, results, calendar files and permissions in two. Only a demo moves a deal to its next stage and counts in the results.

A public booking is also an enquiry, so it follows the same rules for referral links, attribution and handling as a written question.

Double booking is stopped twice: bookings wait for each other, and a database rule refuses overlapping meetings of the same person.

**Consequences.** Meetings that a person has in another calendar are unknown here until sync is built, so they need to be entered as time off. A customer who cancels frees the time at once. The emailed link works without signing in, so it opens one meeting only and shows neither names nor notes.
