# 4. No job queue yet

**Status:** accepted

**Context.** The plan named a PostgreSQL job queue. The timed work turned out to be four short, repeatable steps.

**Decision.** Run them once a minute under a database lock. Write events to a table that nothing outside consumes yet.

**Consequences.** Fewer moving parts. Add a queue and an outbox reader with email and real payouts in R1, which need retries for each item.
