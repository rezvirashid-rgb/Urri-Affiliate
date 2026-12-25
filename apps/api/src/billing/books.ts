import type { Tx } from '@app/db'

/** Sums that must hold at any moment, whatever has happened. Returns one line for each that does not. */
export async function bookFaults(tx: Tx): Promise<string[]> {
  const unbalanced = await tx.rows(`SELECT t.currency, sum(l.amount_minor)::text AS out FROM core.ledger_entries l JOIN core.ledger_transactions t ON t.id = l.transaction_id GROUP BY t.entity_id, t.currency HAVING sum(l.amount_minor) <> 0`)
  // What the payables say is still owed must equal what the ledger says is owed.
  const drift = await tx.rows(`
    WITH y AS (SELECT org_id, entity_id, currency, sum(amount_minor) FILTER (WHERE status NOT IN ('paid', 'clawed_back', 'reversed')) AS owed FROM core.payables GROUP BY 1, 2, 3),
         l AS (SELECT e.org_id, t.entity_id, t.currency, -sum(e.amount_minor) AS owed FROM core.ledger_entries e JOIN core.ledger_transactions t ON t.id = e.transaction_id WHERE e.org_id IS NOT NULL GROUP BY 1, 2, 3)
    SELECT coalesce(o.name, 'Unknown') AS name, currency FROM y FULL JOIN l USING (org_id, entity_id, currency) LEFT JOIN core.organizations o ON o.id = org_id WHERE coalesce(y.owed, 0) <> coalesce(l.owed, 0)`)
  return [...unbalanced.map((b) => `The ${b.currency} books are out by ${b.out} (smallest units)`), ...drift.map((d) => `What is owed to ${d.name} in ${d.currency} differs from the books`)]
}
