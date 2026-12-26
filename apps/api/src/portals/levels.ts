import type { Tx } from '@app/db'

export interface Level { position: number; name: string; min_sales: number; benefit: string; priority_support: boolean }

/** A partner's level comes from paid orders alone. It changes benefits, never a commission already agreed or earned. */
export async function levelOf(tx: Tx, orgId: string): Promise<Level & { sales: number; next?: Level }> {
  const n = (await tx.row(
    `SELECT count(*)::int AS n FROM core.orders o JOIN core.opportunities op ON op.id = o.opportunity_id
     WHERE op.partner_org_id = $1 AND o.added_to IS NULL AND EXISTS (SELECT 1 FROM core.invoices i WHERE i.order_id = o.id AND i.status IN ('paid', 'part_refunded'))`, [orgId]))!.n as number
  const all = await tx.rows(`SELECT * FROM core.partner_levels ORDER BY position`) as unknown as Level[]
  const at = all.filter((l) => l.min_sales <= n).at(-1)!
  return { ...at, sales: n, next: all.find((l) => l.min_sales > n) }
}
