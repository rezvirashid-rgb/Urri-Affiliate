# 14. One permanent attribution record for each referral

**Status:** accepted

**Context.** Commission depends on who brought a customer and under which terms. Teams, links and members change over time.

**Decision.** A trigger writes one row when a lead is created: product, campaign, partner, member, team and its name, link or code, time, customer, source and terms version. The application cannot change it. A correction is a new row with a reason.

**Consequences.** History survives restructuring. Correcting a record needs a desk screen, which is not built yet.
