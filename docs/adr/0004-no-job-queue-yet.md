# 4. No job queue yet

**Status:** accepted

**Context.** The plan named a PostgreSQL job queue. The timed work turned out to be four short, repeatable steps.

**Decision.** Run them once a minute under a database lock. Write events to a table that nothing outside consumes yet.

**Consequences.** Fewer moving parts. Email and webhooks now have an `outbox` table with retries for each item. Add a queue when real payouts start or one server is not enough.
