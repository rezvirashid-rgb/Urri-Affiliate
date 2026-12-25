# 17. Specialist staff roles

**Context.** The platform team needs more than three roles, and existing staff must keep what they can do today.

**Decision.** Coordinator is shown as Operations manager and admin as Super admin; their rights are unchanged. Supplier relationship, product and compliance managers can read what staff read, and may change only the paths listed for them in `STAFF_AREAS`, including actions in their area that otherwise need an admin.

**Consequence.** A new staff action is closed to specialists until its path is added. Screens still show buttons a specialist cannot use; the API refuses with the reason.
