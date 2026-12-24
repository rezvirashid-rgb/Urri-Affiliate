# 3. Database views for each audience

**Status:** accepted

**Context.** Row-level security filters rows, not columns. Hiding a company needs both.

**Decision.** Partners, companies and customers read through their own schema of views, under their own database role. Row-level security on the base tables is a default-deny backup.

**Consequences.** A forgotten filter in application code cannot expose a hidden company. New fields must be added to a view on purpose. Staff reads and all writes use the system role, so they depend on application checks.
